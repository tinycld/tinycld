// Says why a page gives no answer. A trace has no JS stack, and Playwright shows a frozen page only as an action that
// timed out. A freeze can end by itself in some seconds, so the harness looks during the test and not after it.
import { existsSync } from 'node:fs'
import { appendFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { BrowserContext, CDPSession, Page, TestInfo } from '@playwright/test'
import { ANSWER_MS, answerOf, pause } from './answer'
import { traceFrames } from './frame-trace'
import {
    type BrowserProcess,
    browserProcesses,
    describeMachine,
    type TakeTurn,
    threadsOf,
} from './process-state'

const ASK_EACH_MS = 500
// The limit for an answer is some short timers and not one long one. After a stop of the test process, a late timer ends
// before the process reads the answer that waits. Of short timers, only the first is late.
const LIMIT_TURN_MS = 500
const LIMIT_TURNS = 3
const LIMIT_MS = LIMIT_TURNS * LIMIT_TURN_MS
const CLOSE_MS = 200
const CPU_SAMPLE_MS = 500
/** A stack can come before this one is run. The code of its frame then shows this text. */
const QUESTION = "'the question of the harness'"
const STACKS = 2
/** A trace is large, and a test can have many freezes. */
const TRACE_FILES = 3
const MAX_FRAMES = 30
const CODE_AROUND = 100
const CPU_NOT_KNOWN = 'The CPU use is not known.'
/** The processes that can hold a page. */
const SAMPLED = ['renderer', 'browser', 'gpu-process']

const clock = (time: number) => new Date(time).toISOString()

/** Puts the time of a look before its text, and says so when the freeze ended before the look did. */
type Timed = (look: () => Promise<string>) => Promise<string>

/** The files of one freeze, and its line for the log of the run. */
interface FreezeRecord {
    /** Adds to the text at once, so a run that stops here keeps it. */
    write: (text: string) => Promise<void>
    /**
     * Starts a file with the threads of each process. They can end after the freeze, and nothing waits for them before
     * `finish`. Gives the reason when it makes no files: there is no turn for them, or the files of another freeze that
     * still lasts have them.
     */
    addThreads: (
        processes: BrowserProcess[],
        timed: Timed,
        ended: Promise<unknown>
    ) => Promise<string | undefined>
    /** Keeps the events of a trace for a person, and gives the line that says where they are, or why there is no file. */
    addTrace: (events: unknown[]) => Promise<string>
    say: (line: string) => void
}

/** The records of one test. */
export function freezeRecords(
    pathOf: (name: string) => string,
    say: (line: string) => void,
    takeTurn: TakeTurn
) {
    const files: string[] = []
    const threads: Promise<void>[] = []
    let count = 0
    let hasThreads = false

    async function writeThreads(path: string, process: BrowserProcess, timed: Timed) {
        files.push(path)
        try {
            await writeFile(path, await timed(() => threadsOf(process, path)))
        } catch (error) {
            // A file that the disk refuses must not make the test fail
            say(`The threads of a frozen page have no file: ${error}`)
        }
    }
    return {
        say,
        newRecord(): FreezeRecord {
            count += 1
            const number = count
            const name = `frozen-page-${number}`
            const path = pathOf(`${name}.txt`)
            files.push(path)
            return {
                write: text => appendFile(path, text),
                addThreads: async (processes, timed, ended) => {
                    if (hasThreads) return 'another freeze of this test has the turn'
                    // Before the wait for the turn: two pages can freeze together
                    hasThreads = true
                    const turn = await takeTurn()
                    if (turn.end === undefined) {
                        hasThreads = false
                        return turn.refusal
                    }
                    ended.then(() => {
                        hasThreads = false
                    })
                    const writing = processes.map(process =>
                        writeThreads(
                            pathOf(`${name}-${process.type}-${process.id}.txt`),
                            process,
                            timed
                        )
                    )
                    threads.push(Promise.all(writing).then(turn.end))
                    return undefined
                },
                addTrace: async events => {
                    if (number > TRACE_FILES) {
                        return `The trace has no file: a test keeps those of its first ${TRACE_FILES} freezes.`
                    }
                    const tracePath = pathOf(`${name}.trace.json`)
                    files.push(tracePath)
                    return writeFile(tracePath, JSON.stringify({ traceEvents: events })).then(
                        () => `The trace: ${basename(tracePath)}`,
                        error => `The trace has no file: ${error}`
                    )
                },
                say: line => say(`${line} See ${path}`),
            }
        },
        /** The paths of the files, when each is complete. */
        async finish(): Promise<string[]> {
            await Promise.all(threads)
            return files.filter(path => existsSync(path))
        },
    }
}

type FreezeRecords = ReturnType<typeof freezeRecords>

interface EndOptions {
    /** Asks each page one more time, so a page that froze at the end of a failed test is in the record too. */
    looksAgain: boolean
}

export interface FreezeWatch {
    end: (options: EndOptions) => Promise<void>
}

/**
 * Asks each page of the context for an answer, from its start, and makes a record of each freeze.
 *
 * The debugger must be on before a page freezes. Measured on a page in an endless loop: `newCDPSession` answers, and
 * `Debugger.enable`, `Debugger.pause` and `Runtime.terminateExecution` do not. With the debugger on, `Debugger.pause`
 * works. It costs about 10 s of the 290 s of the e2e.
 */
export function watchFrozenPages(context: BrowserContext, records: FreezeRecords): FreezeWatch {
    const watches: FreezeWatch[] = []
    const watch = (page: Page) => {
        watches.push(watchPage(context, page, records))
    }
    context.pages().forEach(watch)
    context.on('page', watch)
    return {
        end: async options => {
            context.off('page', watch)
            await Promise.all(watches.map(({ end }) => end(options)))
        },
    }
}

/** Ends the watches while the pages are open. */
export async function endWatches(
    { status, expectedStatus }: Pick<TestInfo, 'status' | 'expectedStatus'>,
    watches: FreezeWatch[]
): Promise<void> {
    await Promise.all(watches.map(({ end }) => end({ looksAgain: status !== expectedStatus })))
}

/** Puts the records with the test, also with one that passed. */
export async function attachFreezes(
    testInfo: Pick<TestInfo, 'attach'>,
    { finish }: Pick<FreezeRecords, 'finish'>
): Promise<void> {
    for (const path of await finish()) {
        const contentType = path.endsWith('.json') ? 'application/json' : 'text/plain'
        await testInfo.attach('frozen-page', { path, contentType })
    }
}

/** What ends a freeze. `gone` is a page that closed or whose process ended. */
type FreezeEnd = 'answered' | 'gone' | 'test ended'

function watchPage(context: BrowserContext, page: Page, records: FreezeRecords): FreezeWatch {
    const ending = Promise.withResolvers<'test ended'>()
    // Playwright gives no answer and no error for a page whose process is gone
    const gone = Promise.withResolvers<'gone'>()
    let isEnding = false
    let looksAgain = false
    let isGone = false
    const go = () => {
        isGone = true
        gone.resolve('gone')
    }
    page.once('crash', go)
    page.once('close', go)
    const opening = openPage(context, page, gone.promise, records.say).catch(() => undefined)
    let lastAnswer = Date.now()

    /** False when there is nothing more to watch. A freeze of the page is over then, and has its record. */
    async function isAnswered(
        answer: Promise<FreezeEnd>,
        isHeld: () => boolean,
        opened?: OpenedPage
    ): Promise<boolean> {
        const asked = Date.now()
        const isOver = () => isGone || (isEnding && (!looksAgain || isHeld()))
        const lateMs = await limitOf(answer, isHeld, isOver)
        if (lateMs === undefined) {
            lastAnswer = Date.now()
            return !isOver()
        }
        const freeze = { answer, ending: ending.promise, asked, lateMs, lastAnswer }
        const { end, at } = await recordFreeze(context, page, opened, freeze, records.newRecord())
        lastAnswer = at
        return end === 'answered'
    }

    async function watch() {
        // The browser itself can be what gives no answer, and then no page opens
        const isOpen = opening.then(opened => (opened === undefined ? 'gone' : 'answered'))
        if (!(await isAnswered(isOpen, () => false))) return
        const opened = await opening
        if (opened === undefined) return
        for (;;) {
            const isLast = isEnding
            if (!(await isAnswered(opened.ask(), opened.isHeld, opened)) || isLast) return
            await Promise.race([pause(ASK_EACH_MS), ending.promise])
            if (isEnding && !looksAgain) return
        }
    }
    // A watch that fails must not end the test process, and must not be silent
    const watching = watch().catch(error => {
        records.say(`The watch of a page failed: ${error}`)
    })
    return {
        end: async options => {
            looksAgain = options.looksAgain
            isEnding = true
            ending.resolve('test ended')
            await watching
            // A page can live longer than the test. Nothing waits for this: a frozen page gives no answer to it.
            opening.then(opened => opened?.close())
        },
    }
}

/**
 * Waits for the answer until the limit. `undefined` when it came or nobody needs it. If not, how late the timers of this
 * process were: a large number says that the machine gave this process no time either. The time of a held page does not
 * count.
 */
async function limitOf(
    answer: Promise<FreezeEnd>,
    isHeld: () => boolean,
    isOver: () => boolean
): Promise<number | undefined> {
    let turns = 0
    let lateMs = 0
    while (turns < LIMIT_TURNS) {
        const start = performance.now()
        const end = await Promise.race([answer, pause(LIMIT_TURN_MS)])
        if (end !== undefined || isOver()) return undefined
        turns = isHeld() ? 0 : turns + 1
        lateMs = isHeld() ? 0 : lateMs + performance.now() - start - LIMIT_TURN_MS
    }
    return Math.round(lateMs)
}

interface OpenedPage {
    /** Resolves when the page answers or is gone. */
    ask: () => Promise<FreezeEnd>
    /**
     * A dialog of the browser, or a navigation that waits for its server: that is no freeze. Measured: from the start of a
     * navigation to its commit, Chromium keeps `Runtime.evaluate` back, and the scripts of the page go on. So a freeze in
     * that time is not seen.
     */
    isHeld: () => boolean
    isDebuggerOn: () => boolean
    /** The stack at the next JavaScript. The page goes on after it, also when nobody waits for the stack any more. */
    stack: () => Promise<string>
    /** Takes the debugger away. A page that it stopped goes on. */
    close: () => void
}

async function openPage(
    context: BrowserContext,
    page: Page,
    gone: Promise<'gone'>,
    say: (line: string) => void
): Promise<OpenedPage> {
    const session = await context.newCDPSession(page)
    let isDebuggerOn = false
    let hasDialog = false
    let pauses = 0
    let pausing: PromiseWithResolvers<void> | undefined
    let pausedByOther: NodeJS.Timeout | undefined
    let asked: PromiseWithResolvers<string> | undefined
    let mainFrame: string | undefined
    // The document that each frame waits for. A frame has one navigation at a time, so a new one takes the place.
    const navigating = new Map<string, string>()
    const commit = ({ id, loaderId }: { id: string; loaderId: string }) => {
        if (navigating.get(id) === loaderId) navigating.delete(id)
    }

    session.on('Page.frameStartedNavigating', ({ frameId, loaderId, navigationType }) => {
        // A step in the history of one document waits for no server, and it gives no commit
        if (/samedocument$/i.test(navigationType)) navigating.delete(frameId)
        else navigating.set(frameId, loaderId)
    })
    session.on('Page.frameNavigated', ({ frame }) => commit(frame))
    // A download, an empty answer and a stop end a navigation with no new document. Measured: it does not come for the old
    // document while a navigation waits.
    session.on('Page.frameStoppedLoading', ({ frameId }) => navigating.delete(frameId))
    // The first commit can come before the answer to `Page.enable`, and the session then gets no event of it. The answer
    // to `Page.getFrameTree` names that document, but a freeze in its first script can keep the answer back. Playwright
    // sees the commit. It also tells of a change of only the address, which needs no answer from the server. A first
    // document with no HTTP response (`data:`, `about:blank`, `blob:`) has no such answer, so a freeze in its first script
    // can give no record.
    let hasFirstAnswer = false
    page.on('response', response => {
        const request = response.request()
        const status = response.status()
        const isRedirect = status >= 300 && status < 400 && status !== 304
        if (isRedirect || !request.isNavigationRequest()) return
        if (request.frame() === page.mainFrame()) hasFirstAnswer = true
    })
    page.on('framenavigated', frame => {
        const isFirst = mainFrame === undefined && hasFirstAnswer
        if (isFirst && frame === page.mainFrame()) navigating.clear()
    })
    session.on('Page.javascriptDialogOpening', () => {
        hasDialog = true
    })
    session.on('Page.javascriptDialogClosed', () => {
        hasDialog = false
    })
    session.on('Debugger.resumed', () => {
        clearTimeout(pausedByOther)
        pausing?.resolve()
        pausing = undefined
    })
    session.on('Debugger.paused', async ({ callFrames }) => {
        const mine = asked
        asked = undefined
        if (mine === undefined) {
            // Another debugger, which ends the pause, or a `debugger` statement, which nobody ends. The page answers in
            // it, so without this line the test only times out.
            const place = `${page.url()}, in ${callFrames[0]?.functionName || '(anonymous)'}`
            pausedByOther = setTimeout(() => {
                say(
                    `A page stops in a debugger for more than ${LIMIT_MS} ms, and not for the harness: ${place}. Look for a \`debugger\` statement.`
                )
            }, LIMIT_MS)
            return
        }
        pauses += 1
        pausing = Promise.withResolvers<void>()
        // Only a paused page gives its sources
        const text = await describeStack(session, callFrames)
        session.send('Debugger.resume').catch(() => undefined)
        mine.resolve(text)
    })
    gone.then(() => clearTimeout(pausedByOther))
    // A frozen page answers none of these, and a page can close before it answers
    session.send('Page.enable').catch(() => undefined)
    session.send('Page.getFrameTree').then(
        ({ frameTree }) => {
            mainFrame = frameTree.frame.id
            commit(frameTree.frame)
        },
        () => undefined
    )
    session.send('Debugger.enable').then(
        () => {
            isDebuggerOn = true
        },
        () => undefined
    )

    async function ask(): Promise<FreezeEnd> {
        for (;;) {
            await pausing?.promise
            const pausesBefore = pauses
            const end = await session.send('Runtime.evaluate', { expression: QUESTION }).then(
                () => 'answered' as const,
                // The error of a closed page can come before its event. Any other error is an answer of the page.
                async () => (await Promise.race([gone, pause(CLOSE_MS)])) ?? 'answered'
            )
            // A page that is paused in a loop answers too, and its loop goes on after the pause
            if (pauses === pausesBefore) return end
        }
    }
    return {
        ask: () => Promise.race([ask(), gone]),
        // In a slow first load, the name of the main frame comes only with the commit
        isHeld: () =>
            hasDialog ||
            (mainFrame === undefined ? navigating.size > 0 : navigating.has(mainFrame)),
        isDebuggerOn: () => isDebuggerOn,
        stack: () => {
            if (asked === undefined) {
                asked = Promise.withResolvers<string>()
                session.send('Debugger.pause').catch(() => undefined)
            }
            return asked.promise
        },
        close: () => {
            clearTimeout(pausedByOther)
            session.detach().catch(() => undefined)
        },
    }
}

interface Freeze {
    /** The answer that did not come in time. It ends the freeze. */
    answer: Promise<FreezeEnd>
    /** The end of the test. The page can still be frozen then. */
    ending: Promise<FreezeEnd>
    /** The time of the question with no answer. */
    asked: number
    /** How late the timers of this process were while it waited. */
    lateMs: number
    lastAnswer: number
}

const NOTES: Partial<Record<FreezeEnd, string>> = {
    answered:
        'The page answered during this look, so the facts can be of the time after the freeze.',
    gone: 'The page closed during this look.',
}

const RESULTS: Record<FreezeEnd, (time: string) => string> = {
    answered: time => `It answered again at ${time}`,
    gone: time => `The page closed at ${time}, with no answer before it`,
    'test ended': () => 'It gave no answer until the end of the test',
}

async function recordFreeze(
    context: BrowserContext,
    page: Page,
    opened: OpenedPage | undefined,
    { answer, ending, asked, lateMs, lastAnswer }: Freeze,
    record: FreezeRecord
): Promise<{ end: FreezeEnd; at: number }> {
    const url = page.url()
    let ended: { end: FreezeEnd; at: number } | undefined
    const back = answer.then(end => {
        ended = { end, at: Date.now() }
        return end
    })
    const backOrEnding = Promise.race([back, ending])
    const timed: Timed = async look => {
        const start = Date.now()
        const text = await look()
        const note = ended === undefined ? '' : `${NOTES[ended.end]}\n`
        return `From ${clock(start)} to ${clock(Date.now())}:\n${note}${text}`
    }
    const writePart = (text: string) => record.write(`${text}\n\n`)
    const writeLook: WriteLook = async look => writePart(await timed(look))
    const header = writePart(
        `${url} gives no answer.
The last answer was at ${clock(lastAnswer)}, and the question with no answer at ${clock(asked)}.
The timers of the test process were ${lateMs} ms late in this time.`
    )
    const hasEnded = () => ended !== undefined
    // All at one time: each fact is of the freeze only while it lasts
    await Promise.all([
        header,
        writeStacks(opened, backOrEnding, hasEnded, writeLook),
        writeBrowser(context, hasEnded, writeLook, record.addTrace),
        browserProcesses().then(async processes => {
            const sampled = processes.filter(({ type }) => SAMPLED.includes(type))
            const refusal = await record.addThreads(sampled, timed, backOrEnding)
            if (refusal !== undefined) {
                await writePart(`This record has no files of the threads: ${refusal}.`)
            }
            await writeLook(() => describeMachine(processes))
        }),
    ])

    const last = await backOrEnding
    const { end, at } = ended ?? { end: last, at: Date.now() }
    const seconds = ((at - lastAnswer) / 1000).toFixed(1)
    const line = `${RESULTS[end](clock(at))}, ${seconds} s after the last answer.`
    await record.write(`${line}\n`)
    record.say(`A page froze: ${url}. ${line}`)
    return { end, at }
}

type WriteLook = (look: () => Promise<string>) => Promise<void>

/**
 * A loop gives its stack in some milliseconds. Two equal stacks are a loop, and two different ones are a long work that
 * goes on. A page that waits in the browser gives a stack only after the wait, and that one names the code that waited.
 */
async function writeStacks(
    opened: OpenedPage | undefined,
    backOrEnding: Promise<FreezeEnd>,
    hasEnded: () => boolean,
    writeLook: WriteLook
): Promise<void> {
    if (!opened?.isDebuggerOn()) {
        await writeLook(async () => 'It froze before its debugger was on, so there is no stack.')
        return
    }
    for (let look = 0; look < STACKS; look++) {
        const stack = opened.stack()
        let hasStopped = false
        await writeLook(async () => {
            const start = performance.now()
            const text = await answerOf(stack)
            hasStopped = text !== undefined
            if (hasStopped) {
                const stackMs = Math.round(performance.now() - start)
                return `JavaScript stopped ${stackMs} ms after the question for a stack:\n${text}`
            }
            const reason = hasEnded() ? '' : ', so the browser itself is busy or waits'
            return `No JavaScript stopped in ${ANSWER_MS} ms${reason}.`
        })
        if (!hasStopped) {
            const limit = backOrEnding.then(end =>
                end === 'answered' ? pause(ANSWER_MS) : undefined
            )
            const late = await Promise.race([stack, limit])
            if (late !== undefined) {
                await writeLook(async () => `The first JavaScript after the wait:\n${late}`)
            }
            return
        }
        await pause(CPU_SAMPLE_MS)
        if (hasEnded()) return
    }
}

/** What the browser process says. It can be what hangs, so each call has a bound. */
async function writeBrowser(
    context: BrowserContext,
    hasEnded: () => boolean,
    writeLook: WriteLook,
    addTrace: FreezeRecord['addTrace']
): Promise<void> {
    const opening = context.browser()?.newBrowserCDPSession()
    if (opening === undefined) return writeLook(async () => CPU_NOT_KNOWN)
    await writeLook(() => describeProcesses(opening))
    // After the CPU time, so that time has no part of the trace. The session had its time to open.
    const session = await answerOf(opening, 0)
    if (session !== undefined && !hasEnded()) {
        await writeLook(async () => {
            const { events, text } = await traceFrames(session)
            return events === undefined ? text : `${text}\n${await addTrace(events)}`
        })
    }
    // Also a session that came after the limit
    opening.then(session => session.detach()).catch(() => undefined)
}

/**
 * If the browser process answers, and the CPU time of each process: one that uses the CPU is in a loop, and one that uses
 * none waits for another thread or process.
 */
async function describeProcesses(opening: Promise<CDPSession>): Promise<string> {
    const start = performance.now()
    const session = await answerOf(opening)
    const version = session && (await answerOf(session.send('Browser.getVersion')))
    if (session === undefined || version === undefined) {
        return `The browser process gives no answer in ${ANSWER_MS} ms.\n${CPU_NOT_KNOWN}`
    }
    const answerMs = Math.round(performance.now() - start)
    const answered = `The browser process (${version.product}) answers in ${answerMs} ms.`
    const sample = () => answerOf(session.send('SystemInfo.getProcessInfo'))
    const before = await sample()
    const sampled = performance.now()
    await pause(CPU_SAMPLE_MS)
    const after = await sample()
    const duringMs = Math.round(performance.now() - sampled)
    if (before === undefined || after === undefined) return `${answered}\n${CPU_NOT_KNOWN}`
    const lines = after.processInfo.map(({ id, type, cpuTime }) => {
        const cpuBefore = before.processInfo.find(process => process.id === id)?.cpuTime ?? 0
        return `  ${type} ${id}: ${Math.round((cpuTime - cpuBefore) * 1000)} ms`
    })
    return `${answered}\nCPU time of each process of the browser in ${duringMs} ms:\n${lines.join('\n')}`
}

async function describeStack(session: CDPSession, frames: Frame[]): Promise<string> {
    const shown = frames.slice(0, MAX_FRAMES)
    const sources = await sourcesOf(session, shown)
    return shown.map(frame => describeFrame(frame, sources.get(frame.location.scriptId))).join('\n')
}

/** The source of each script of the frames, read one time: most frames are of one file, and it can have megabytes. */
async function sourcesOf(session: CDPSession, frames: Frame[]) {
    const ids = [...new Set(frames.map(({ location }) => location.scriptId))]
    const sources = await Promise.all(
        ids.map(async scriptId => {
            const script = await answerOf(session.send('Debugger.getScriptSource', { scriptId }))
            return [scriptId, script?.scriptSource] as const
        })
    )
    return new Map(sources)
}

interface Frame {
    functionName: string
    url: string
    location: { scriptId: string; lineNumber: number; columnNumber?: number }
}

/** The names of a build are short, so each line has the code too: no file of the build stays after a CI run. */
function describeFrame(frame: Frame, source = ''): string {
    const { lineNumber, columnNumber = 0 } = frame.location
    const line = source.split('\n')[lineNumber] ?? ''
    const code = line.slice(Math.max(0, columnNumber - CODE_AROUND), columnNumber + CODE_AROUND)
    const name = frame.functionName || '(anonymous)'
    return `  at ${name} (${frame.url}:${lineNumber + 1}:${columnNumber + 1})\n      ${code.trim()}`
}
