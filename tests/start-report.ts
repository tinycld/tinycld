// A start of a test server that fails, or that is not ready at its limit, says what the server wrote and when. The
// harness of Ferrobase (`@ferrobase/client/testing`) has no limit for a start, and keeps the output only to itself: it
// shows it when the process ends, and not when a limit of the caller ends the wait first.
//
// A report goes to a log. So it has no stdout (the ready line has tokens) and no free text of a line, which can have the
// text of a user: of a log line only its level, module and code, and of a fault line only its kind and place.
import type { ChildProcess } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

const MOST_LINES = 40
const MOST_LINE_LENGTH = 300
const KILL_AFTER_MS = 2000

// `<time>  LEVEL target{spans}: message key=value`
const LOG_LINE =
    /^\d{4}-\d\d-\d\dT\S+\s+(TRACE|DEBUG|INFO|WARN|ERROR)\s+(?:\S+\{.*?\}: )?([\w:.-]+): (.*)$/
const CODE = /\scode="?([a-z][a-z0-9_]{0,63})\b/
// What else a server writes when it cannot start: an error of the command, or a panic
const FAULT_LINE = /^(error|Caused by):/
const PANIC_PLACE = /^thread '.*panicked at ([\w./-]+:\d+:\d+)/

// An address needs no dot. The name of a package has nothing before its `@`, so it stays
const clean = (text: string) =>
    text.replace(/[^\s"'<>=(]+@[^\s"'<>)]+/g, '(address)').slice(0, MOST_LINE_LENGTH)

function reportLine(line: string): string {
    const [, level, target, message] = LOG_LINE.exec(line) ?? []
    if (level !== undefined) {
        const [, code] = CODE.exec(` ${message}`) ?? []
        return clean(`${level} ${target}${code ? ` code=${code}` : ''}`)
    }
    const [, place] = PANIC_PLACE.exec(line) ?? []
    if (place !== undefined) return clean(`panic at ${place}`)
    const [, kind] = FAULT_LINE.exec(line) ?? []
    return kind ? `${kind}: (text left out)` : '(line left out)'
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

/** SIGTERM, and SIGKILL for a process that is still there `KILL_AFTER_MS` later. */
function end(child: ChildProcess) {
    child.kill('SIGTERM')
    const kill = setTimeout(() => child.kill('SIGKILL'), KILL_AFTER_MS)
    child.once('close', () => clearTimeout(kill))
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
            if (seen.child) end(seen.child)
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
