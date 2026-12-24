// Says why a page gives no answer. A trace has no JS stack, and Playwright shows a frozen page only as an action that
// timed out.
import { writeFile } from 'node:fs/promises'
import type { BrowserContext, CDPSession, Page, TestInfo } from '@playwright/test'

const ANSWER_MS = 2000
const CPU_SAMPLE_MS = 500
const MAX_FRAMES = 30
const CODE_AROUND = 100
const CPU_NOT_KNOWN = 'The CPU use is not known.'

const pause = (ms: number) => new Promise<undefined>(resolve => setTimeout(resolve, ms))

/** The value, or `undefined` when it does not come in `ANSWER_MS` or the page is gone. */
const answerOf = <T>(value: Promise<T>): Promise<T | undefined> =>
    Promise.race([value.catch(() => undefined), pause(ANSWER_MS)])

/** A page that closed is not frozen, so an error counts as an answer. */
const isFrozen = async (session: CDPSession): Promise<boolean> => {
    const ping = session.send('Runtime.evaluate', { expression: '1' }).then(
        () => true,
        () => true
    )
    return (await answerOf(ping)) === undefined
}

/**
 * Watches the pages of the context, from their start.
 *
 * The debugger must be on before a page freezes. Measured on a page in an endless loop: `newCDPSession` answers, and
 * `Debugger.enable`, `Debugger.pause` and `Runtime.terminateExecution` do not. With the debugger on, `Debugger.pause`
 * works. It costs about 10 s of the 290 s of the e2e.
 */
export function watchFrozenPages(context: BrowserContext) {
    const watched: WatchedPage[] = []
    const watch = (page: Page) => {
        const session = context.newCDPSession(page)
        const debuggerOn = session.then(opened => opened.send('Debugger.enable')).then(() => true)
        // A page can close before they answer
        session.catch(() => undefined)
        debuggerOn.catch(() => undefined)
        watched.push({ page, session, debuggerOn })
    }
    context.pages().forEach(watch)
    context.on('page', watch)

    /** One text for each page that gives no answer now. */
    return async function frozenPages(): Promise<string[]> {
        const texts = await Promise.all(
            watched.map(async ({ page, session, debuggerOn }) => {
                const opened = page.isClosed() ? undefined : await answerOf(session)
                if (opened === undefined || !(await isFrozen(opened))) return []
                const isDebuggerOn = (await answerOf(debuggerOn)) === true
                const reason = await reasonOf(context, opened, isDebuggerOn)
                return [`${page.url()} gives no answer.\n${reason}`]
            })
        )
        return texts.flat()
    }
}

interface WatchedPage {
    page: Page
    session: Promise<CDPSession>
    debuggerOn: Promise<boolean>
}

/** Puts the report of the frozen pages with a test that did not end as it must. */
export async function attachFrozenPages(
    testInfo: Pick<TestInfo, 'status' | 'expectedStatus' | 'outputPath' | 'attach'>,
    frozenPages: () => Promise<string[]>
): Promise<void> {
    if (testInfo.status === testInfo.expectedStatus) return
    const texts = await frozenPages()
    if (texts.length === 0) return
    const path = testInfo.outputPath('frozen-page.txt')
    await writeFile(path, texts.join('\n\n'))
    await testInfo.attach('frozen-page', { path, contentType: 'text/plain' })
}

async function reasonOf(
    context: BrowserContext,
    session: CDPSession,
    isDebuggerOn: boolean
): Promise<string> {
    if (!isDebuggerOn) {
        return `It froze before its debugger was on, so there is no stack.\n${await cpuOf(context)}`
    }
    const stack = await stackOf(session)
    if (stack !== undefined) return `It runs JavaScript:\n${stack}`
    return `It runs no JavaScript that can stop, so the browser itself is busy or waits.\n${await cpuOf(context)}`
}

async function stackOf(session: CDPSession): Promise<string | undefined> {
    const paused = new Promise<Frame[]>(resolve =>
        session.once('Debugger.paused', ({ callFrames }) => resolve(callFrames))
    )
    void answerOf(session.send('Debugger.pause'))
    const frames = await answerOf(paused)
    if (frames === undefined) return undefined
    const shown = frames.slice(0, MAX_FRAMES)
    const sources = await sourcesOf(session, shown)
    // A paused page answers nothing, also when its loop would end
    await answerOf(session.send('Debugger.resume'))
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

/**
 * A process that uses the CPU is in a loop, and one that uses none waits for another thread or process. The browser can
 * be what hangs, so each call has a bound and no error goes out: the stacks of the other pages must stay.
 */
async function cpuOf(context: BrowserContext): Promise<string> {
    const browser = context.browser()
    const session = browser === null ? undefined : await answerOf(browser.newBrowserCDPSession())
    if (session === undefined) return CPU_NOT_KNOWN
    const sample = () => answerOf(session.send('SystemInfo.getProcessInfo'))
    const before = await sample()
    await pause(CPU_SAMPLE_MS)
    const after = await sample()
    await answerOf(session.detach())
    if (before === undefined || after === undefined) return CPU_NOT_KNOWN
    const lines = after.processInfo.map(({ id, type, cpuTime }) => {
        const start = before.processInfo.find(process => process.id === id)?.cpuTime ?? 0
        return `  ${type} ${id}: ${Math.round((cpuTime - start) * 1000)} ms`
    })
    return `CPU time of each process of the browser in ${CPU_SAMPLE_MS} ms:\n${lines.join('\n')}`
}
