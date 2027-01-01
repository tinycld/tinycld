// A start of a test server that fails, or that is not ready at its limit, says what the server wrote and when. The
// harness of Ferrobase (`@ferrobase/client/testing`) has no limit for a start, and keeps the output only to itself: it
// shows it when the process ends, and not when a limit of the caller ends the wait first.
//
// A report goes to a log, so it has no stdout (the ready line has tokens), of a log line only its level, target and fixed
// words, and no message of a package, which can have the text of a user.
import type { ChildProcess } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

const MOST_LINES = 40
const MOST_LINE_LENGTH = 300

// `<time>  LEVEL target{spans}: message key=value`
const LOG_LINE =
    /^\d{4}-\d\d-\d\dT\S+\s+(TRACE|DEBUG|INFO|WARN|ERROR)\s+(?:\S+\{.*?\}: )?([\w:.-]+): (.*)$/
// What else a server writes when it cannot start: an error of the command, or a panic
const FAULT_LINE = /^(error|thread '|Caused by)|panicked at/

const clean = (text: string) =>
    text
        // With a dot in the domain, so that the name of a package stays
        .replace(/[\w.+=-]+@[\w-]+(\.[\w-]+)+/g, '(address)')
        .replace(/(token|secret|password|key)=\S+/gi, '$1=(left out)')
        .replace(/[A-Za-z0-9_-]{24,}/g, '(left out)')
        .slice(0, MOST_LINE_LENGTH)

function reportLine(line: string): string {
    const [, level, target = '', message = ''] = LOG_LINE.exec(line) ?? []
    if (level === undefined) return FAULT_LINE.test(line) ? clean(line) : '(line left out)'
    if (!target.startsWith('ferrobase')) return `${level} ${target}: (message left out)`
    // The fields after the message have the values
    const [words = ''] = message.split(/\s+[\w.]+=/)
    return clean(`${level} ${target}: ${words}`)
}

/** The process that `start` spawns before its first wait, with what it writes to stderr and how it ends. */
function watch(start: () => void, since: () => number) {
    const seen = {
        lines: [] as string[],
        spawnedAt: undefined as number | undefined,
        ended: '',
        child: undefined as ChildProcess | undefined,
    }
    const { lines } = seen
    const children: ChildProcess[] = []
    const onChild = (event: unknown) => {
        children.push((event as { process: ChildProcess }).process)
    }
    subscribe('child_process', onChild)
    try {
        start()
    } finally {
        unsubscribe('child_process', onChild)
    }
    const [child] = children
    if (child === undefined) return seen
    seen.child = child
    seen.spawnedAt = since()
    let rest = ''
    const add = (line: string) => {
        lines.push(`  +${since()} ms  ${reportLine(line)}`)
        if (lines.length > MOST_LINES) lines.shift()
    }
    child.stderr?.on('data', chunk => {
        const parts = (rest + String(chunk)).split('\n')
        rest = parts.pop() ?? ''
        parts.filter(Boolean).forEach(add)
    })
    child.once('close', (code, signal) => {
        if (rest) add(rest)
        seen.ended = `(code ${code}, signal ${signal})`
    })
    return seen
}

export interface ReportOptions {
    /** Below the limit of the caller, so that this error shows and not that one. */
    limitMs: number
    /** The steps before the start, with their times in milliseconds. */
    steps?: Record<string, number>
}

/** `start`, which must spawn its server before its first wait, as `startServer` does. */
export function startWithReport<Server extends { stop(): Promise<unknown> }>(
    start: () => Promise<Server>,
    { limitMs, steps = {} }: ReportOptions
): Promise<Server> {
    const from = Date.now()
    const since = () => Date.now() - from
    let started: Promise<Server> | undefined
    const seen = watch(() => {
        started = start()
    }, since)

    const report = (what: string) =>
        new Error(
            [
                what,
                ...Object.entries(steps).map(([step, ms]) => `${step} took ${ms} ms`),
                seen.spawnedAt === undefined ? 'spawn: not seen' : `spawn at +${seen.spawnedAt} ms`,
                'ready line: none',
                `the last lines of the server (its log starts with the seed, which has no line of its own):`,
                ...(seen.lines.length > 0 ? seen.lines : ['  none']),
            ].join('\n')
        )

    return new Promise((resolve, reject) => {
        let isOver = false
        const limit = setTimeout(() => {
            isOver = true
            seen.child?.kill('SIGTERM')
            reject(report(`the test server was not ready after ${limitMs} ms`))
        }, limitMs)
        started?.then(
            server => {
                clearTimeout(limit)
                // Ready after the limit: nobody else stops it
                if (isOver) return void server.stop()
                resolve(server)
            },
            (error: Error) => {
                clearTimeout(limit)
                // The message of the harness has the raw output after its first `: `
                const [first = ''] = error.message.split(': ')
                const ended = seen.ended
                    ? `the test server ended before it was ready ${seen.ended}`
                    : `the test server did not start: ${clean(first)}`
                reject(report(ended))
            }
        )
    })
}
