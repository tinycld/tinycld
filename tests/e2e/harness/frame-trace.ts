// What the frames of a frozen page wait for, from a short trace of the browser. The compositor of a page writes its state
// from its own thread, so the trace has it also when the main thread hangs.
import type { Browser, CDPSession } from '@playwright/test'
import { z } from 'zod'
import { ANSWER_MS, answerOf, pause } from './answer'

const TRACE_MS = 500
/** Fewer states do not show that nothing moves. Measured in a freeze: 90 to 125. */
const MIN_STATES = 10
const CATEGORIES = [
    'cc',
    'disabled-by-default-cc.debug.scheduler',
    'disabled-by-default-cc.debug.scheduler.frames',
]
/** No event has this category. An empty list can mean the usual categories. */
const NO_CATEGORIES = ['none']

export interface FrameTrace {
    /** Absent when the browser gave no whole trace. */
    events?: unknown[]
    /** The result, for the record of the freeze. */
    text: string
}

const notDecided = (reason: string) => `The frames: not decided. ${reason}`

type Trace = { events: unknown[]; problem?: undefined } | { events?: undefined; problem: string }

/** Takes a trace of all processes of the browser. Each step has a limit: the browser can be what hangs. */
async function takeTrace(session: CDPSession, categories: string[], ms: number): Promise<Trace> {
    const events: unknown[] = []
    const completed = Promise.withResolvers<string>()
    session.on('Tracing.dataCollected', ({ value }) => events.push(...value))
    session.on('Tracing.tracingComplete', () => completed.resolve('done'))
    /** `done`, the error of the browser, or `undefined` with no answer in time. */
    const resultOf = (step: Promise<unknown>) =>
        answerOf(
            step.then(
                () => 'done',
                (error: Error) => error.message
            )
        )

    const started = await resultOf(
        session.send('Tracing.start', {
            transferMode: 'ReportEvents',
            traceConfig: { includedCategories: categories, excludedCategories: ['*'] },
        })
    )
    if (started === undefined) {
        // It can start later, and nobody must pay for it then
        session.send('Tracing.end').catch(() => undefined)
        return { problem: `The trace did not start in ${ANSWER_MS} ms.` }
    }
    if (started !== 'done') return { problem: `The browser gives no trace: ${started}` }

    await pause(ms)
    const ended = await resultOf(session.send('Tracing.end').then(() => completed.promise))
    if (ended === undefined) return { problem: `The trace did not end in ${ANSWER_MS} ms.` }
    if (ended !== 'done') return { problem: `The trace did not end: ${ended}` }
    return { events }
}

/**
 * Takes one empty trace, before a page can freeze. Measured: the first trace of a browser waits for the main thread of
 * each page, and it gives nothing of a page that hangs. The later ones do not wait. It took 23 to 83 ms. Gives the
 * problem, if there is one, and never an error.
 */
export async function prepareTraces(browser: Browser): Promise<string | undefined> {
    const opening = browser.newBrowserCDPSession()
    const session = await answerOf(opening)
    const problem =
        session === undefined
            ? 'The browser gave no session.'
            : (await takeTrace(session, NO_CATEGORIES, 0)).problem
    // Also a session that came after the limit
    opening.then(session => session.detach()).catch(() => undefined)
    return problem
}

/** Takes a trace of the frames of all pages of the browser. */
export async function traceFrames(session: CDPSession): Promise<FrameTrace> {
    const { events, problem } = await takeTrace(session, CATEGORIES, TRACE_MS)
    if (events === undefined) return { text: notDecided(problem) }
    const processes = await answerOf(session.send('SystemInfo.getProcessInfo'))
    const browser = processes?.processInfo.find(({ type }) => type === 'browser')
    if (browser === undefined) {
        return { events, text: notDecided('The browser did not name its processes.') }
    }
    return { events, text: describeFrames(events, browser.id) }
}

const schedulerState = z.object({
    name: z.literal('SchedulerStateMachine'),
    pid: z.number(),
    args: z.object({
        cc_scheduler_state: z.object({
            state_machine: z.object({
                major_state: z.object({ begin_main_frame_state: z.string() }),
                minor_state: z.object({ has_pending_tree: z.boolean() }),
            }),
        }),
    }),
})

/**
 * One line for each renderer with frames in the trace. The trace does not say which page a renderer has. The process of
 * the browser has frames too, and they are of no page.
 */
export function describeFrames(events: unknown[], browser: number): string {
    const states = events.flatMap(event => {
        const { data } = schedulerState.safeParse(event)
        if (data === undefined || data.pid === browser) return []
        const { major_state, minor_state } = data.args.cc_scheduler_state.state_machine
        const frame = major_state.begin_main_frame_state.replace('BEGIN_MAIN_FRAME_', '')
        return [{ pid: data.pid, frame, hasPendingTree: minor_state.has_pending_tree }]
    })
    if (states.length === 0) return notDecided('No page has a frame in the trace.')
    const byRenderer = Map.groupBy(states, ({ pid }) => pid)
    return [...byRenderer]
        .map(([pid, states]) => `The frames of renderer ${pid}: ${resultOfStates(states)}`)
        .join('\n')
}

interface FrameState {
    /** The state of the frame of the main thread: `IDLE`, `SENT`, `READY_TO_COMMIT` … */
    frame: string
    hasPendingTree: boolean
}

function resultOfStates(states: FrameState[]): string {
    const names = new Set(
        states.map(({ frame, hasPendingTree }) =>
            hasPendingTree ? `${frame} with a pending tree` : frame
        )
    )
    const seen = `(${[...names].join(', ')})`
    // In a freeze, nothing moves. A page with frames that go on has each state in turn.
    if (names.size > 1) return `not decided. The state changed during the trace ${seen}.`
    if (states.length < MIN_STATES) {
        return `not decided. The trace has fewer than ${MIN_STATES} states ${seen}.`
    }
    const { frame, hasPendingTree } = states[0]
    if (frame === 'READY_TO_COMMIT') {
        return hasPendingTree
            ? `a commit is ready, and it waits for a pending tree ${seen}.`
            : `a commit is ready, and there is no pending tree ${seen}.`
    }
    if (frame === 'SENT') {
        return hasPendingTree
            ? `a frame waits for the main thread, and there is a pending tree ${seen}.`
            : `a frame waits for the main thread ${seen}.`
    }
    return hasPendingTree ? `a pending tree is not active ${seen}.` : `not decided ${seen}.`
}
