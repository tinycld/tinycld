// Says why a page gives no answer. A trace has no JS stack, and Playwright shows a frozen page only as an action that
// timed out.
import type { BrowserContext, CDPSession, Page } from '@playwright/test'

const ANSWER_MS = 2000
const CPU_SAMPLE_MS = 500
const MAX_FRAMES = 30
const CODE_AROUND = 100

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
 * Watches the pages of the context, from their start: a frozen page takes `Debugger.pause`, and does not take
 * `Debugger.enable`.
 */
export function watchFrozenPages(context: BrowserContext) {
    const watched: { page: Page; session: Promise<CDPSession | undefined> }[] = []
    const watch = (page: Page) => {
        const session = context.newCDPSession(page).then(async opened => {
            await opened.send('Debugger.enable')
            return opened
        })
        // A page can close before its session is there
        watched.push({ page, session: session.catch(() => undefined) })
    }
    context.pages().forEach(watch)
    context.on('page', watch)

    /** One text for each page that gives no answer now. */
    return async function frozenPages(): Promise<string[]> {
        const texts = await Promise.all(
            watched.map(async ({ page, session }) => {
                const opened = page.isClosed() ? undefined : await answerOf(session)
                if (opened === undefined || !(await isFrozen(opened))) return []
                return [`${page.url()} gives no answer.\n${await reasonOf(context, opened)}`]
            })
        )
        return texts.flat()
    }
}

async function reasonOf(context: BrowserContext, session: CDPSession): Promise<string> {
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
    const lines = await Promise.all(
        frames.slice(0, MAX_FRAMES).map(frame => describeFrame(session, frame))
    )
    return lines.join('\n')
}

interface Frame {
    functionName: string
    url: string
    location: { scriptId: string; lineNumber: number; columnNumber?: number }
}

/** The names of a build are short, so each line has the code too: no file of the build stays after a CI run. */
async function describeFrame(session: CDPSession, frame: Frame): Promise<string> {
    const { scriptId, lineNumber, columnNumber = 0 } = frame.location
    const script = await answerOf(session.send('Debugger.getScriptSource', { scriptId }))
    const line = script?.scriptSource.split('\n')[lineNumber] ?? ''
    const code = line.slice(Math.max(0, columnNumber - CODE_AROUND), columnNumber + CODE_AROUND)
    const name = frame.functionName || '(anonymous)'
    return `  at ${name} (${frame.url}:${lineNumber + 1}:${columnNumber + 1})\n      ${code.trim()}`
}

/** A process that uses the CPU is in a loop, and one that uses none waits for another thread or process. */
async function cpuOf(context: BrowserContext): Promise<string> {
    const browser = context.browser()
    if (browser === null) return 'The CPU use is not known.'
    const session = await browser.newBrowserCDPSession()
    const sample = async () =>
        (await session.send('SystemInfo.getProcessInfo')).processInfo.map(
            ({ id, type, cpuTime }) => ({ id, type, cpuTime })
        )
    const before = await sample()
    await pause(CPU_SAMPLE_MS)
    const after = await sample()
    await session.detach()
    const lines = after.map(({ id, type, cpuTime }) => {
        const start = before.find(process => process.id === id)?.cpuTime ?? 0
        return `  ${type} ${id}: ${Math.round((cpuTime - start) * 1000)} ms`
    })
    return `CPU time of each process of the browser in ${CPU_SAMPLE_MS} ms:\n${lines.join('\n')}`
}
