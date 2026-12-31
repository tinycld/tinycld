// The record of a frozen page. The harness watches the pages of each test, but not of most tests here: these freeze a
// page on purpose, and each has a watch of its own, with a directory that the run does not keep.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { BrowserContext, CDPSession, Page, TestInfo } from '@playwright/test'
import { describeFrames, prepareTraces } from './harness/frame-trace'
import { endWatches, freezeRecords, watchFrozenPages } from './harness/frozen-page'
import {
    browserProcessesIn,
    describeLinuxThreads,
    type TakeTurn,
    threadTurns,
} from './harness/process-state'
import { test as base, expect } from './harness/test'

/** Longer than the limit of an answer and the time between two questions. */
const HELD_MS = 3000
/** The start of each part of a record: the time of the look. */
const LOOK = /^From \d{4}-\S+Z to \d{4}-\S+Z:$/m
/** A freeze on purpose must not take the turn of a real one. */
const noTurn: TakeTurn = async () => ({ refusal: 'a test of the watch takes none' })

interface Watched {
    /** The lines for the log of the run. */
    lines: string[]
    watch: (context: BrowserContext) => ReturnType<typeof watchFrozenPages>
    text: () => Promise<string>
    /** The names of the files in the directory. */
    files: () => Promise<string[]>
    /** The paths that the harness puts with the test, when each file is complete. */
    finish: () => Promise<string[]>
}

interface Fixtures {
    directory: string
    /** Only for the tests that read the files of the threads: `sample` takes much CPU. */
    takesThreads: boolean
    watched: Watched
}

const test = base.extend<Fixtures>({
    watchesFreezes: false,
    takesThreads: [false, { option: true }],
    directory: async ({ browserName }, use) => {
        const path = await mkdtemp(join(tmpdir(), `frozen-page-${browserName}-`))
        await use(path)
        await rm(path, { recursive: true })
    },
    watched: async ({ directory, takesThreads }, use) => {
        const lines: string[] = []
        // A lock of its own, so a freeze of another worker does not take the turn
        const records = freezeRecords(
            name => join(directory, name),
            line => lines.push(line),
            takesThreads ? threadTurns(`${directory}-lock`, 2) : noTurn
        )
        await use({
            lines,
            finish: records.finish,
            watch: context => watchFrozenPages(context, records),
            text: () => readFile(join(directory, 'frozen-page-1.txt'), 'utf8'),
            files: () => readdir(directory),
        })
        // A test that does not look at the files must wait for them too, before the directory goes away
        await records.finish()
    },
})

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Starts a loop that ends after `ms`, or that a cookie ends: a page in a loop takes nothing else from outside. */
const startLoop = (page: Page, ms = Number.MAX_SAFE_INTEGER) =>
    page.evaluate(ms => {
        const spin = (end: number) => {
            for (let turn = 0; turn >= 0; turn = 1) {
                if (performance.now() > end || document.cookie.includes('stop')) return
            }
        }
        setTimeout(function startOfLoop() {
            spin(performance.now() + ms)
        }, 0)
    }, ms)

/** Makes the page wait in the browser, with its one thread, for an answer that comes after `ms`. */
async function startWait(page: Page, ms: number) {
    await page.route('**/late-answer', async route => {
        await pause(ms)
        await route.fulfill({ body: '' })
    })
    await page.evaluate(() => {
        const afterWait = () => document.title.length
        setTimeout(function startOfWait() {
            const request = new XMLHttpRequest()
            request.open('GET', '/late-answer', false)
            request.send()
            afterWait()
        }, 0)
    })
}

/** A server that gives `/` after `ms`, and nothing else. `page.route` is not the same: it holds the page in another way. */
async function startServer(
    ms: number,
    html: string,
    answer = (response: ServerResponse) => {
        response.setHeader('content-type', 'text/html')
        response.end(html)
    }
) {
    const requested = Promise.withResolvers<void>()
    const server = createServer(async (request, response) => {
        if (!request.url?.match(/^\/(\?|$)/)) return
        requested.resolve()
        await pause(ms)
        answer(response)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return {
        url: `http://127.0.0.1:${port}/`,
        requested: requested.promise,
        stop: () => {
            server.closeAllConnections()
            server.close()
        },
    }
}

/**
 * A context where the watch sends its first command after the start of a navigation. Measured: the session then gets no
 * event of the commit.
 */
// full load: the load is what the watch looks at
function lateSession(
    context: BrowserContext,
    page: Page,
    { url, requested }: { url: string; requested: Promise<void> }
) {
    let going: Promise<unknown> | undefined
    const late: BrowserContext = Object.create(context, {
        newCDPSession: {
            value: async () => {
                const session = await context.newCDPSession(page)
                going = page.goto(url, { waitUntil: 'commit' })
                await requested
                return session
            },
        },
    })
    return { context: late, loaded: async () => going }
}

test('a loop that ends by itself gives one record with its stack', async ({
    page,
    context,
    watched,
}) => {
    const watch = watched.watch(context)
    await page.goto('/')
    const start = Date.now()
    await startLoop(page, HELD_MS)
    await expect.poll(() => watched.lines).toHaveLength(1)
    // A page answers also while the harness pauses it, and that is not the end of the freeze
    expect(Date.now() - start).toBeGreaterThanOrEqual(HELD_MS)
    await watch.end({ looksAgain: false })

    const text = await watched.text()
    expect(text).toMatch(/JavaScript stopped \d+ ms after/)
    expect(text).toMatch(/at spin .*\n[\s\S]*at startOfLoop/)
    expect(text).toContain('turn >= 0')
    expect(text).toMatch(/The browser process \(.+\) answers in \d+ ms/)
    expect(text).toMatch(/renderer \d+: \d+ ms/)
    expect(text).toMatch(/Load of the machine: \d/)
    expect(text).toMatch(/Free memory: \d+ of \d+ MB/)
    expect(text).toMatch(/It answered again at .+, \d+\.\d s after the last answer/)
    expect(watched.lines[0]).toMatch(/A page froze: http.+ It answered again/)

    const texts = (await watched.files()).filter(name => name.endsWith('.txt'))
    expect(texts).toEqual(['frozen-page-1.txt'])
})

// full load: a test server of its own, with no app
test.describe('the frames', () => {
    /** Each picture of the page needs a frame. */
    const animate = (page: Page) =>
        page.evaluate(() => {
            const draw = () => {
                document.title = String(performance.now())
                document.body.style.opacity = String(0.5 + Math.random() / 2)
                requestAnimationFrame(draw)
            }
            draw()
        })

    test('of a page that waits are in a trace, and the record says what they wait for', async ({
        page,
        context,
        directory,
        watched,
    }) => {
        const watch = watched.watch(context)
        await page.goto('/')
        await animate(page)
        await startWait(page, 2 * HELD_MS)
        await expect.poll(() => watched.lines, { timeout: 15_000 }).toHaveLength(1)
        await watch.end({ looksAgain: false })
        expect(await watched.text()).toMatch(
            /The frames of renderer \d+: a frame waits for the main thread \(SENT\)\.\nThe trace: frozen-page-1\.trace\.json/
        )
        const path = join(directory, 'frozen-page-1.trace.json')
        expect(await watched.finish()).toContain(path)
        const { traceEvents } = JSON.parse(await readFile(path, 'utf8'))
        expect(JSON.stringify(traceEvents)).toContain('BEGIN_MAIN_FRAME_SENT')
    })

    for (const { name, isPrepared, line } of [
        {
            name: 'are known in the first freeze of a new browser that is prepared',
            isPrepared: true,
            line: /a frame waits for the main thread \(SENT\)\.\nThe trace: frozen-page-1\.trace\.json/,
        },
        {
            // The trace did not start on macOS. No other system was measured, so each result is right here.
            name: 'do not stop the record in the first freeze of a new browser that a spec starts',
            isPrepared: false,
            line: /The frames(: not decided\.| of renderer \d+: )/,
        },
    ]) {
        test(name, async ({ playwright, server, watched }) => {
            const browser = await playwright.chromium.launch()
            if (isPrepared) expect(await prepareTraces(browser)).toBeUndefined()
            const page = await browser.newPage()
            const watch = watched.watch(page.context())
            await page.goto(server.url)
            await animate(page)
            await startWait(page, 2 * HELD_MS)
            await expect.poll(() => watched.lines, { timeout: 15_000 }).toHaveLength(1)
            await watch.end({ looksAgain: false })
            await browser.close()
            const text = await watched.text()
            expect(text).toMatch(line)
            expect(text).toMatch(/renderer \d+: \d+ ms/)
            expect(text).toContain('Load of the machine')
            expect(text).toContain('It answered again')
        })
    }

    test('have a file for the first 3 freezes of a test, and a line for each', async ({
        directory,
    }) => {
        const records = freezeRecords(
            name => join(directory, name),
            () => {},
            async () => ({ refusal: 'no turn' })
        )
        const lines: string[] = []
        for (let freeze = 1; freeze <= 4; freeze++) {
            lines.push(await records.newRecord().addTrace([]))
        }
        expect(lines).toEqual([
            'The trace: frozen-page-1.trace.json',
            'The trace: frozen-page-2.trace.json',
            'The trace: frozen-page-3.trace.json',
            'The trace has no file: a test keeps those of its first 3 freezes.',
        ])
        expect((await records.finish()).map(path => basename(path))).toEqual([
            'frozen-page-1.trace.json',
            'frozen-page-2.trace.json',
            'frozen-page-3.trace.json',
        ])
    })

    test('need a browser that answers, and its problem is only a text', async ({ browser }) => {
        const prepare = (newBrowserCDPSession: () => Promise<unknown>) =>
            prepareTraces(
                Object.create(browser, { newBrowserCDPSession: { value: newBrowserCDPSession } })
            )
        const problems = [
            await prepare(() => new Promise(() => {})),
            await prepare(async () => {
                throw new Error('no session')
            }),
            await prepare(async () => {
                const session = await browser.newBrowserCDPSession()
                const send = async () => {
                    throw new Error('no trace')
                }
                return Object.create(session, { send: { value: send } })
            }),
        ]
        expect(problems).toEqual([
            'The browser gave no session.',
            'The browser gave no session.',
            'The browser gives no trace: no trace',
        ])
    })

    test('are not known when the trace does not end, and the record is complete', async ({
        browser,
        page,
        context,
        watched,
    }) => {
        const newBrowserCDPSession = async () => {
            const session = await browser.newBrowserCDPSession()
            const send = (...args: Parameters<CDPSession['send']>) =>
                args[0] === 'Tracing.end' ? new Promise(() => {}) : session.send(...args)
            return Object.create(session, { send: { value: send } })
        }
        const slow: BrowserContext = Object.create(context, {
            browser: { value: () => ({ newBrowserCDPSession }) },
        })
        const watch = watched.watch(slow)
        await page.goto('/')
        await startLoop(page, 2 * HELD_MS)
        await expect.poll(() => watched.lines, { timeout: 15_000 }).toHaveLength(1)
        await watch.end({ looksAgain: false })
        const text = await watched.text()
        expect(text).toContain('The frames: not decided. The trace did not end in 2000 ms.')
        expect(text).toMatch(/renderer \d+: \d+ ms/)
        expect(text).toContain('Load of the machine')
        expect(text).toContain('It answered again')
        expect((await watched.files()).filter(name => name.includes('trace'))).toEqual([])
    })

    test('of a page that answers are not looked at', async ({ page, context, watched }) => {
        let sessions = 0
        const counted: BrowserContext = Object.create(context, {
            browser: {
                value: () => {
                    sessions += 1
                    return context.browser()
                },
            },
        })
        const watch = watched.watch(counted)
        await page.goto('/')
        await pause(HELD_MS)
        await watch.end({ looksAgain: true })
        expect(sessions).toBe(0)
        expect(await watched.files()).toEqual([])
    })

    /** The browser process has frames of its own. */
    const BROWSER = 1
    const state = (frame: string, hasPendingTree: boolean, pid = 7) => ({
        name: 'SchedulerStateMachine',
        pid,
        args: {
            cc_scheduler_state: {
                state_machine: {
                    major_state: { begin_main_frame_state: `BEGIN_MAIN_FRAME_${frame}` },
                    minor_state: { has_pending_tree: hasPendingTree },
                },
            },
        },
    })
    /** A state that does not change, in the lowest number of events that decides. */
    const still = (...args: Parameters<typeof state>) => Array(10).fill(state(...args))
    const other = { name: 'Scheduler::BeginFrame', pid: 7, args: {} }
    for (const { events, line } of [
        {
            events: [other, ...still('READY_TO_COMMIT', true), other],
            line: 'The frames of renderer 7: a commit is ready, and it waits for a pending tree (READY_TO_COMMIT with a pending tree).',
        },
        {
            events: still('READY_TO_COMMIT', false),
            line: 'The frames of renderer 7: a commit is ready, and there is no pending tree (READY_TO_COMMIT).',
        },
        {
            events: still('SENT', false),
            line: 'The frames of renderer 7: a frame waits for the main thread (SENT).',
        },
        {
            events: still('SENT', false).slice(1),
            line: 'The frames of renderer 7: not decided. The trace has fewer than 10 states (SENT).',
        },
        {
            events: still('SENT', true),
            line: 'The frames of renderer 7: a frame waits for the main thread, and there is a pending tree (SENT with a pending tree).',
        },
        {
            events: still('IDLE', true),
            line: 'The frames of renderer 7: a pending tree is not active (IDLE with a pending tree).',
        },
        {
            events: still('IDLE', false),
            line: 'The frames of renderer 7: not decided (IDLE).',
        },
        {
            events: [state('SENT', false), state('READY_TO_COMMIT', true)],
            line: 'The frames of renderer 7: not decided. The state changed during the trace (SENT, READY_TO_COMMIT with a pending tree).',
        },
        {
            events: [...still('SENT', false), ...still('IDLE', true, 8)],
            line: 'The frames of renderer 7: a frame waits for the main thread (SENT).\nThe frames of renderer 8: a pending tree is not active (IDLE with a pending tree).',
        },
        {
            events: [...still('SENT', false, BROWSER), ...still('IDLE', true, 9)],
            line: 'The frames of renderer 9: a pending tree is not active (IDLE with a pending tree).',
        },
        {
            events: [other],
            line: 'The frames: not decided. No page has a frame in the trace.',
        },
    ]) {
        test(`give the line "${line.replace('\n', ' ')}"`, () => {
            expect(describeFrames(events, BROWSER)).toBe(line)
        })
    }
})

test.describe('the threads', () => {
    test.use({ takesThreads: true })

    test('are in one set of files when two pages freeze together', async ({
        context,
        directory,
        server,
        watched,
    }) => {
        const watch = watched.watch(context)
        const pages = [await context.newPage(), await context.newPage()]
        for (const page of pages) await page.goto('/')
        for (const page of pages) await startLoop(page)
        const textOf = (name: string) => readFile(join(directory, name), 'utf8')
        for (const name of ['frozen-page-1.txt', 'frozen-page-2.txt']) {
            await expect.poll(watched.files).toContain(name)
            await expect.poll(() => textOf(name)).toContain('Load of the machine')
        }
        await context.addCookies([{ name: 'stop', value: '1', url: server.url }])
        await expect.poll(() => watched.lines).toHaveLength(2)
        await watch.end({ looksAgain: false })

        expect(await watched.finish()).toHaveLength((await watched.files()).length)
        const texts = [await textOf('frozen-page-1.txt'), await textOf('frozen-page-2.txt')]
        const withNone = texts.filter(text =>
            text.includes(
                'This record has no files of the threads: another freeze of this test has the turn.'
            )
        )
        expect(withNone).toHaveLength(1)
        const owner = texts[0] === withNone[0] ? 2 : 1
        const threads = (await watched.files()).filter(name => /-\d+-/.test(name))
        for (const name of threads) {
            expect(name).toMatch(new RegExp(`^frozen-page-${owner}-[a-z-]+-\\d+\\.txt$`))
            expect(await textOf(name)).toMatch(LOOK)
        }
        // The two pages, and the browser that they share
        expect(threads.filter(name => name.includes('-renderer-'))).toHaveLength(2)
        expect(threads.filter(name => name.includes('-browser-'))).toHaveLength(1)
    })
})

test('a turn for the threads is for one at a time, and for two in a worker', async ({
    directory,
}) => {
    const lock = join(directory, 'lock')
    const [here, elsewhere] = [threadTurns(lock, 2), threadTurns(lock, 2)]
    const first = await here()
    expect(first).toHaveProperty('end')
    expect(await elsewhere()).toEqual({
        refusal: `another freeze has the turn, in the worker with process ${process.pid}`,
    })
    await first.end?.()
    const second = await elsewhere()
    expect(second).toHaveProperty('end')
    await second.end?.()
    await (await here()).end?.()
    expect(await here()).toEqual({ refusal: 'this worker already had its 2 turns' })
    expect(await readdir(directory)).toEqual([])
})

test('a worker that is gone does not keep the turn', async ({ directory }) => {
    const lock = join(directory, 'lock')
    const gone = spawn(process.execPath, ['--version'])
    await once(gone, 'exit')
    await writeFile(lock, String(gone.pid))
    const workers = Array.from({ length: 5 }, () => threadTurns(lock, 1))
    const turns = await Promise.all(workers.map(take => take()))
    const [turn, ...others] = turns.filter(({ end }) => end !== undefined)
    expect(others).toEqual([])
    expect(turn).toBeDefined()
    // The lock is now of a worker that lives
    expect((await threadTurns(lock, 1)()).refusal).toContain(`process ${process.pid}`)
    await turn?.end?.()
    expect((await threadTurns(lock, 1)()).end).toBeDefined()
})

test('a page that waits in the browser gives a record with no stack, and goes on', async ({
    page,
    context,
    watched,
}) => {
    const watch = watched.watch(context)
    await page.goto('/')
    // Longer than the limit of an answer and of a stack
    await startWait(page, 2 * HELD_MS)
    await page.evaluate(() => 1)
    await expect.poll(() => watched.lines).toHaveLength(1)
    await watch.end({ looksAgain: false })
    const text = await watched.text()
    expect(text).toContain('No JavaScript stopped in 2000 ms, so the browser itself is busy')
    expect(text).toMatch(/The first JavaScript after the wait:\n[\s\S]*at startOfWait/)
    expect(text).toMatch(/renderer \d+: \d+ ms/)
    expect(text).toContain('It answered again')
    // The question for a stack did not leave the page paused
    expect(await page.evaluate(() => 2)).toBe(2)
})

test('a look that ends after the freeze says so', async ({ page, context, server, watched }) => {
    // The freeze ends when this look starts, and the look waits for an answer until its limit
    const newBrowserCDPSession = async () => {
        await context.addCookies([{ name: 'stop', value: '1', url: server.url }])
        return new Promise(() => {})
    }
    const slow: BrowserContext = Object.create(context, {
        browser: { value: () => ({ newBrowserCDPSession }) },
    })
    const watch = watched.watch(slow)
    await page.goto('/')
    await startLoop(page)
    await expect.poll(() => watched.lines).toHaveLength(1)
    await watch.end({ looksAgain: false })
    const parts = (await watched.text()).split('\n\n')
    expect(parts.find(part => part.includes('The browser process gives no answer'))).toMatch(
        /^From .+ to .+:\nThe page answered during this look/
    )
})

for (const { name, start } of [
    { name: 'load', start: 'setTimeout(firstLoad, 200)' },
    { name: 'script', start: 'firstLoad()' },
]) {
    test(`a page that freezes in its first ${name} gives a record`, async ({
        page,
        context,
        watched,
    }) => {
        // The image gets no answer, so the page freezes before its load ends
        const busy = await startServer(
            HELD_MS / 10,
            `<img src="/image"><script>function firstLoad() {
                const end = performance.now() + ${HELD_MS}
                while (performance.now() < end) Math.sqrt(end)
            }
            ${start}</script>`
        )
        const late = lateSession(context, page, busy)
        const watch = watched.watch(late.context)
        await expect.poll(() => watched.lines, { timeout: 10_000 }).toHaveLength(1)
        await late.loaded()
        await watch.end({ looksAgain: false })
        busy.stop()
        // The first script races with the start of the debugger
        expect(await watched.text()).toMatch(
            name === 'script' ? /at firstLoad|It froze before its debugger was on/ : /at firstLoad/
        )
    })
}

// full load: the first load of each new page is the subject
test('a slow first load gives no record', async ({ context, watched }) => {
    const slow = await startServer(HELD_MS, 'Slow')
    const watch = watched.watch(context)
    // The answers to the watch race with the start of the load, so one page does not always show an error here
    const loads = Array.from({ length: 6 }, async (_, index) => {
        const page = await context.newPage()
        // Chromium loads the same address for one page at a time
        await page.goto(`${slow.url}?page=${index}`)
    })
    await Promise.all(loads)
    await watch.end({ looksAgain: false })
    slow.stop()
    expect(watched.lines).toEqual([])
})

test('a slow first load that is older than the watch gives no record', async ({
    page,
    context,
    watched,
}) => {
    const slow = await startServer(HELD_MS, 'Slow')
    const late = lateSession(context, page, slow)
    const watch = watched.watch(late.context)
    await slow.requested
    await late.loaded()
    await watch.end({ looksAgain: false })
    slow.stop()
    expect(watched.lines).toEqual([])
})

test('a page that closes in its freeze did not answer', async ({ context, watched }) => {
    const watch = watched.watch(context)
    const page = await context.newPage()
    await page.goto('/')
    await startLoop(page)
    await expect.poll(watched.files).toContain('frozen-page-1.txt')
    await expect.poll(watched.text).toContain('Load of the machine')
    // The page is still frozen, so the looks until now are all of the freeze
    expect(await watched.text()).toMatch(LOOK)
    expect(await watched.text()).not.toContain('during this look')
    await page.close()
    await expect.poll(() => watched.lines).toHaveLength(1)
    await watch.end({ looksAgain: true })
    expect(watched.lines[0]).toMatch(/The page closed at .+, with no answer before it/)
    expect(await watched.text()).not.toContain('It answered again')
})

test('a browser that opens no page gives a record with no stack', async ({
    page,
    context,
    watched,
}) => {
    const late: BrowserContext = Object.create(context, {
        newCDPSession: {
            value: async () => {
                await pause(HELD_MS)
                return context.newCDPSession(page)
            },
        },
    })
    const watch = watched.watch(late)
    await expect.poll(() => watched.lines).toHaveLength(1)
    await watch.end({ looksAgain: false })
    expect(await watched.text()).toContain('It froze before its debugger was on')
    expect(watched.lines[0]).toContain('It answered again')
})

test('a `debugger` statement gives a line in the log', async ({ page, context, watched }) => {
    const watch = watched.watch(context)
    await page.goto('/')
    const stopped = page.evaluate(function stopHere() {
        // biome has a rule against the statement itself
        new Function('debugger')()
    })
    await expect.poll(() => watched.lines).toHaveLength(1)
    expect(watched.lines[0]).toMatch(/A page stops in a debugger for more than 1500 ms/)
    // The watch takes its debugger away, so the page goes on
    await watch.end({ looksAgain: false })
    await stopped
    expect(await watched.files()).toEqual([])
})

test('a page that closes in a short stop of a debugger gives no line', async ({
    context,
    watched,
}) => {
    const watch = watched.watch(context)
    const page = await context.newPage()
    await page.goto('/')
    const other = await context.newCDPSession(page)
    await other.send('Debugger.enable')
    const paused = new Promise(resolve => other.once('Debugger.paused', resolve))
    await other.send('Debugger.pause')
    const held = page.evaluate(() => 1).catch(() => undefined)
    await paused
    await page.close()
    await held
    await pause(HELD_MS)
    expect(watched.lines).toEqual([])
    await watch.end({ looksAgain: false })
})

test('a file that the disk refuses does not make the test fail', async ({ directory }) => {
    const lines: string[] = []
    const { newRecord, finish } = freezeRecords(
        name => join(directory, /renderer|trace/.test(name) ? 'missing' : '.', name),
        line => lines.push(line),
        threadTurns(join(directory, 'lock'), 1)
    )
    const record = newRecord()
    await record.write('One')
    const processes = [{ id: 999_999_999, type: 'renderer' }]
    await record.addThreads(processes, look => look(), Promise.resolve())
    expect(await record.addTrace([])).toMatch(/^The trace has no file: .*ENOENT/)
    expect(await finish()).toEqual([join(directory, 'frozen-page-1.txt')])
    expect(lines).toEqual([expect.stringMatching(/have no file: .*ENOENT/)])
})

// full load: a slow load of the document is the subject
test('a page that freezes after a slow navigation gives a record', async ({
    page,
    context,
    watched,
}) => {
    const watch = watched.watch(context)
    await page.goto('/')
    await page.route('**/slow', async route => {
        await pause(HELD_MS)
        await route.fulfill({ contentType: 'text/html', body: 'Slow' })
    })
    await page.goto('/slow')
    await startLoop(page, HELD_MS)
    await page.evaluate(() => 1)
    await expect.poll(() => watched.lines).toHaveLength(1)
    await watch.end({ looksAgain: false })
    expect(await watched.text()).toContain('at spin')
})

// full load: a slow load of the document is the subject
test.describe('an old document that changes its address in a slow navigation gives no record, when the session', () => {
    interface Site {
        page: Page
        context: BrowserContext
        watch: Watched['watch']
        first: Awaited<ReturnType<typeof startServer>>
        slow: Awaited<ReturnType<typeof startServer>>
    }
    /** The app does this after its load. The frame has commits of its own. */
    const changeAddress = (page: Page) =>
        page.evaluate(() => {
            setTimeout(() => history.replaceState(null, '', location.href), 200)
            setTimeout(() => history.pushState(null, '', '/?other'), 400)
            setTimeout(() => {
                location.hash = 'part'
            }, 600)
            setTimeout(() => {
                const frame = document.createElement('iframe')
                frame.src = '/?frame'
                document.body.append(frame)
            }, 800)
        })
    const goSlowly = async ({ page, slow }: Site) => {
        await changeAddress(page)
        await page.goto(slow.url)
    }
    const sessions: Record<string, (site: Site) => Promise<ReturnType<typeof watchFrozenPages>>> = {
        'saw a commit': async site => {
            const watch = site.watch(site.context)
            // The start of the watch races with the first load, so only the second one is sure to be seen
            await site.page.goto(site.first.url)
            await site.page.goto(site.first.url)
            await goSlowly(site)
            return watch
        },
        'missed the first commit': async site => {
            const late = lateSession(site.context, site.page, site.first)
            const watch = site.watch(late.context)
            await site.first.requested
            await late.loaded()
            await goSlowly(site)
            return watch
        },
        'opens after the first commit': async site => {
            await site.page.goto(site.first.url)
            const watch = site.watch(site.context)
            await goSlowly(site)
            return watch
        },
        'opens in the slow navigation': async site => {
            await site.page.goto(site.first.url)
            await changeAddress(site.page)
            const late = lateSession(site.context, site.page, site.slow)
            const watch = site.watch(late.context)
            await site.slow.requested
            await late.loaded()
            return watch
        },
    }
    for (const [name, navigate] of Object.entries(sessions)) {
        test(name, async ({ page, context, watched }) => {
            const first = await startServer(0, 'First')
            const slow = await startServer(HELD_MS, 'Slow')
            const watch = await navigate({ page, context, watch: watched.watch, first, slow })
            await watch.end({ looksAgain: true })
            first.stop()
            slow.stop()
            expect(watched.lines).toEqual([])
        })
    }
})

test.describe('a page gives a record of a freeze after a navigation', () => {
    const NEVER_MS = 10 * HELD_MS
    interface Case {
        name: string
        ms: number
        answer?: (response: ServerResponse) => void
        /** What the page does while the navigation waits. */
        page?: 'stops it' | 'goes elsewhere'
    }
    const cases: Case[] = [
        {
            name: 'with an empty answer',
            ms: HELD_MS,
            answer: response => response.writeHead(204).end(),
        },
        {
            name: 'that is a download',
            ms: HELD_MS,
            answer: response =>
                response.writeHead(200, { 'content-disposition': 'attachment' }).end('File'),
        },
        { name: 'that failed', ms: HELD_MS, answer: response => response.destroy() },
        { name: 'that the page stopped', ms: NEVER_MS, page: 'stops it' },
        { name: 'that another one replaced', ms: NEVER_MS, page: 'goes elsewhere' },
    ]
    for (const { name, ms, answer, page: act } of cases) {
        test(name, async ({ page, context, watched }) => {
            const watch = watched.watch(context)
            const site = await startServer(ms, 'Slow', answer)
            const other = await startServer(0, 'Other')
            await page.goto('/')
            await page.evaluate(
                ({ url, elsewhere, act, ms }) => {
                    setTimeout(() => location.assign(url), 0)
                    if (act === 'stops it') setTimeout(() => window.stop(), ms)
                    if (act === 'goes elsewhere') setTimeout(() => location.assign(elsewhere), ms)
                },
                { url: site.url, elsewhere: other.url, act, ms: HELD_MS }
            )
            await site.requested
            // The old document takes a freeze too, when the first navigation ends for the second one
            if (act === 'goes elsewhere') await page.waitForURL(other.url)
            // The page takes this only after the navigation. A new document refuses the one for the document before it.
            await expect(() =>
                page.evaluate(ms => {
                    setTimeout(function freezeHere() {
                        const end = performance.now() + ms
                        while (performance.now() < end) Math.sqrt(end)
                    }, 100)
                }, HELD_MS)
            ).toPass()
            await expect.poll(() => watched.lines).toHaveLength(1)
            await watch.end({ looksAgain: false })
            site.stop()
            other.stop()
            expect(await watched.text()).toContain('at freezeHere')
        })
    }

    // full load: a load that does not end is the subject
    test('in the same document, while its load goes on', async ({ page, context, watched }) => {
        // The image gets no answer, so the load does not end
        const loading = await startServer(0, '<img src="/image">')
        const watch = watched.watch(context)
        await page.goto(loading.url, { waitUntil: 'commit' })
        await page.evaluate(() => {
            history.pushState(null, '', '/?other')
            history.back()
        })
        await expect.poll(() => page.url()).toBe(loading.url)
        await startLoop(page, HELD_MS)
        await expect.poll(() => watched.lines).toHaveLength(1)
        await watch.end({ looksAgain: false })
        loading.stop()
        expect(await watched.text()).toContain('at spin')
    })
})

test('the last look at a failed test finds a page that just froze', async ({
    page,
    context,
    server,
    watched,
}) => {
    const watch = watched.watch(context)
    await page.goto('/')
    await startLoop(page)
    await watch.end({ looksAgain: true })
    const text = await watched.text()
    expect(text).toContain('at spin')
    expect(text).toContain('It gave no answer until the end of the test')
    // The page is still frozen after the end of the test, so each look is of the freeze, and there are two stacks
    expect(text.match(/JavaScript stopped/g)).toHaveLength(2)
    expect(text).not.toContain('during this look')
    await context.addCookies([{ name: 'stop', value: '1', url: server.url }])
    expect(await page.evaluate(() => 1)).toBe(1)
})

test('a page that froze before its debugger was on gives the CPU time', async ({
    page,
    context,
    watched,
}) => {
    await page.goto('/')
    await startLoop(page)
    await watched.watch(context).end({ looksAgain: true })
    const text = await watched.text()
    expect(text).toContain('It froze before its debugger was on')
    expect(text).toMatch(/renderer \d+: \d+ ms/)
})

test('a browser that gives no answer leaves the stacks', async ({ page, context, watched }) => {
    let isDetached = false
    const detach = async () => {
        isDetached = true
    }
    const newBrowserCDPSession = async () => {
        await pause(HELD_MS)
        return { detach }
    }
    const silent: BrowserContext = Object.create(context, {
        browser: { value: () => ({ newBrowserCDPSession }) },
    })
    const watch = watched.watch(silent)
    await page.goto('/')
    await startLoop(page)
    await watch.end({ looksAgain: true })
    const text = await watched.text()
    expect(text).toContain('The browser process gives no answer')
    expect(text).toContain('The CPU use is not known.')
    expect(text).toContain('at spin')
    // The session that came after the limit does not stay open
    await expect.poll(() => isDetached).toBe(true)
})

// full load: the loads of a page are the subject
test.describe('no record of', () => {
    interface Case {
        name: string
        hold: (page: Page, context: BrowserContext) => Promise<unknown>
        lines?: unknown[]
    }
    const cases: Case[] = [
        {
            name: 'a held clock',
            hold: async page => {
                await page.clock.install()
                await page.goto('/')
                await page.clock.pauseAt(Date.now() + 60_000)
                await pause(HELD_MS)
            },
        },
        {
            name: 'a dialog of the browser',
            hold: async page => {
                page.once('dialog', async dialog => {
                    await pause(HELD_MS)
                    await dialog.accept()
                })
                await page.evaluate(() => alert('Wait'))
            },
        },
        {
            name: 'a pause by another debugger',
            hold: async (page, context) => {
                const other = await context.newCDPSession(page)
                await other.send('Debugger.enable')
                const paused = new Promise(resolve => other.once('Debugger.paused', resolve))
                await other.send('Debugger.pause')
                const held = page.evaluate(() => 1)
                await paused
                await pause(HELD_MS)
                await other.send('Debugger.resume')
                await held
            },
            lines: [expect.stringContaining('A page stops in a debugger')],
        },
        {
            name: 'a slow navigation',
            hold: async page => {
                await page.route('**/slow', async route => {
                    await pause(HELD_MS)
                    await route.fulfill({ contentType: 'text/html', body: 'Slow' })
                })
                await page.goto('/slow')
            },
        },
        {
            name: 'a closed page',
            hold: async (_page, context) => {
                const second = await context.newPage()
                await second.goto('/')
                await second.close()
                await pause(HELD_MS)
            },
        },
        {
            name: 'an offline context',
            hold: async (_page, context) => {
                await context.setOffline(true)
                await pause(HELD_MS)
                await context.setOffline(false)
            },
        },
    ]
    for (const { name, hold, lines = [] } of cases) {
        test(name, async ({ page, context, watched }) => {
            const watch = watched.watch(context)
            await page.goto('/')
            await hold(page, context)
            await watch.end({ looksAgain: true })
            const hasRecord = (await watched.files()).length > 0
            expect(hasRecord ? await watched.text() : 'none').toBe('none')
            expect(watched.lines).toEqual(lines)
        })
    }

    test('a stop of the test process', async ({ page, context, watched }) => {
        let hasStopped = false
        // The process stops when it has sent a question, so the answer waits and the timer of the limit is late
        const stopping: BrowserContext = Object.create(context, {
            newCDPSession: {
                value: async () => {
                    const session = await context.newCDPSession(page)
                    const send = session.send.bind(session)
                    session.send = (method, ...params) => {
                        const answer = send(method, ...params)
                        if (method === 'Runtime.evaluate' && !hasStopped) {
                            hasStopped = true
                            const end = Date.now() + HELD_MS
                            while (Date.now() < end) Math.sqrt(end)
                        }
                        return answer
                    }
                    return session
                },
            },
        })
        await page.goto('/')
        const watch = watched.watch(stopping)
        await expect.poll(() => hasStopped).toBe(true)
        await watch.end({ looksAgain: true })
        expect(await watched.files()).toEqual([])
    })
})

test.describe('the end of a test', () => {
    for (const { status, looksAgain } of [
        { status: 'passed', looksAgain: false },
        { status: 'timedOut', looksAgain: true },
    ] as const) {
        test(`that ${status} ${looksAgain ? 'has' : 'has not'} one more look`, async () => {
            const ended: unknown[] = []
            const watch = {
                end: async (options: unknown) => {
                    ended.push(options)
                },
            }
            await endWatches({ status, expectedStatus: 'passed' }, [watch])
            expect(ended).toEqual([{ looksAgain }])
        })
    }
})

// In sequence, because the last test looks at the results of the others
// full load: the first load of a page that the test makes itself
base.describe('the harness', () => {
    const lines: string[] = []
    const ended: TestInfo[] = []
    let early: Page
    base.describe.configure({ mode: 'serial' })
    // The log of the run gets no line of a freeze on purpose
    base.use({ freezeLog: { say: line => lines.push(line) }, threads: { takeTurn: noTurn } })
    base.beforeAll(async ({ browser }) => {
        early = await browser.newPage()
    })
    base.afterAll(async () => {
        await early.context().close()
        // CI keeps each file in the directories of the tests
        await Promise.all(
            ended.map(({ outputDir }) => rm(outputDir, { recursive: true, force: true }))
        )
    })

    async function freeze(page: Page, info: TestInfo) {
        ended.push(info)
        const before = lines.length
        await startLoop(page, HELD_MS)
        await expect.poll(() => lines.length).toBe(before + 1)
        expect(lines[before]).toContain(`${info.title}: A page froze`)
    }

    base('watches the page of the test', async ({ page }, info) => {
        await page.goto('/')
        await freeze(page, info)
    })
    base('watches a page that the test makes itself', async ({ browser, server }, info) => {
        const page = await browser.newPage()
        await page.goto(server.url)
        await freeze(page, info)
        await page.context().close()
    })
    base('watches a page that is older than the test', async ({ server }, info) => {
        await early.goto(server.url)
        await freeze(early, info)
    })
    base('puts the records with each of these tests, which pass', async () => {
        expect(ended.map(({ status }) => status)).toEqual(['passed', 'passed', 'passed'])
        for (const { attachments } of ended) {
            expect(attachments.map(({ name }) => name)).toContain('frozen-page')
            const [first] = attachments.filter(({ name }) => name === 'frozen-page')
            const text = await readFile(first?.path ?? '', 'utf8')
            expect(text).toContain('gives no answer')
            expect(text).toContain('no files of the threads: a test of the watch takes none.')
        }
    })
})

test.describe('the state of the processes', () => {
    test('has only the browsers of this process', () => {
        const processes = [
            '    1     0 /sbin/init',
            '   10     1 node playwright',
            '   11    10 /opt/chrome-headless-shell --headless --remote-debugging-pipe',
            '   12    11 /opt/chrome-headless-shell --type=zygote',
            '   13    12 /opt/chrome-headless-shell --type=renderer --lang=en',
            '   14    10 ferrobase test-server --app .',
            '   20     1 /opt/chrome-headless-shell --headless --remote-debugging-pipe',
            '   21    20 /opt/chrome-headless-shell --type=renderer',
        ].join('\n')
        expect(browserProcessesIn(processes, 10)).toEqual([
            { id: 11, type: 'browser' },
            { id: 12, type: 'zygote' },
            { id: 13, type: 'renderer' },
        ])
    })

    // The files of /proc are written here, so this test runs on macOS too
    test('tells what each thread of Linux did', async ({ directory }) => {
        const thread = join(directory, '7')
        const writeTimes = (times: string) => writeFile(join(thread, 'schedstat'), times)
        await mkdir(thread)
        await writeFile(join(thread, 'stat'), '7 (Compositor (1)) S 1 7 7 0 -1 4194560\n')
        await writeFile(join(thread, 'wchan'), 'futex_wait_queue')
        await writeTimes('5000000 1000000 9\n')
        const ended = join(directory, '8')
        await mkdir(ended)
        await writeFile(join(ended, 'stat'), '8 (Ended) S 1 8 8 0 -1 4194560\n')
        await writeFile(join(ended, 'schedstat'), '5000000000 1000000 9\n')
        const text = describeLinuxThreads(directory, async () => {
            await writeTimes('45000000 151000000 12\n')
            // The directory can still be in the list when the files are gone
            await Promise.all(['stat', 'schedstat'].map(name => rm(join(ended, name))))
        })
        expect(await text).not.toContain('\n8 ')
        expect(await text).toContain(
            '7 Compositor (1): state S, wchan futex_wait_queue, ran 40 ms, ready with no CPU 150 ms'
        )
    })
})
