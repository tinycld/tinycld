import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import type { TestServer } from '@ferrobase/client/testing'
import { expect } from 'vitest'

/** The most text of the log that the error of a failed start or a failed call shows. */
const LOG_END = 8192

/** The directory of the log, by the address of the server. */
const directories = new Map<string, string>()

/**
 * Runs a call to a server of `startWithLog`. An answer with the status 500 never says why. So when `run` fails, it throws
 * an error with the text of that error and the end of what the server wrote in its log since the start of the call. Jobs
 * that ran at that time can have lines there too. The first error, with its code and its class, is the `cause`.
 *
 *     await withLog(server, async () => {
 *         const response = await fetch(`${server.url}/api/widgets/make`, { method: 'POST' })
 *         expect(response.status).toBe(200)
 *     })
 */
export async function withLog<T>(
    { url }: Pick<TestServer, 'url'>,
    run: () => Promise<T>
): Promise<T> {
    const directory = directories.get(url)
    if (directory === undefined) throw new Error('withLog needs a server of startWithLog')
    // Only the size, because a test makes many calls, and the log becomes long
    const start = statSync(logFile(directory)).size
    const startTime = performance.now()
    try {
        return await run()
    } catch (error) {
        // The log says that a call ran out of time, but not which limit it passed: the time of the call helps there
        const time = Math.round(performance.now() - startTime)
        const added = readFileSync(logFile(directory)).subarray(start).toString().trim()
        const lines = added.slice(-LOG_END) || '(no line)'
        const message = error instanceof Error ? error.message : String(error)
        // A new error: more than one call can fail with the same one, and the message of a `DOMException` cannot change
        throw new Error(
            `${message}\nThe call took ${time} ms. The end of the log of the server since its start:\n${lines}`,
            { cause: error }
        )
    }
}

/**
 * Starts a server with its log in a file of `directory`. The harness does not give the log of a server, so `start` gets a
 * program that writes it to the file and then is the server. The harness then cannot name the reason of a failed start,
 * so the error gets the end of the log here.
 */
export async function startWithLog(
    directory: string,
    start: (binary: string) => Promise<TestServer>
): Promise<TestServer> {
    const real = process.env.FERROBASE_BIN ?? resolve('../ferrobase/ferrobase')
    const program = join(directory, 'ferrobase')
    const text = `#!/bin/sh\nexec "${real}" "$@" 2>>"${logFile(directory)}"\n`
    writeFileSync(program, text, { mode: 0o755 })
    try {
        const server = await start(program)
        directories.set(server.url, directory)
        return server
    } catch (error) {
        const log = existsSync(logFile(directory)) ? logOf(directory).slice(-LOG_END) : ''
        throw new Error(`${(error as Error).message}\n${log}`, { cause: error })
    }
}

const logFile = (directory: string) => join(directory, 'server.log')

export const logOf = (directory: string) => readFileSync(logFile(directory), 'utf8')

const linesWith = (directory: string, isWanted: (line: string) => boolean) =>
    logOf(directory).split('\n').filter(isWanted)

/** The lines of the log that have each of these texts. */
export const linesOf = (directory: string, ...texts: string[]) =>
    linesWith(directory, line => texts.every(text => line.includes(text)))

/**
 * Runs writes to a server of `startWithLog`, whose hooks must all end in time. After `hook_timeout`, the client sends a
 * write again for 31 s and says nothing (G127), and a job starts again too. So a write that passes at a second try looks
 * like a good one. The log tells it, and at once. An error of `run` is the `cause` of the error here, as in `withLog`.
 */
export async function inTime<T>(
    server: Pick<TestServer, 'url'>,
    run: () => Promise<T>
): Promise<T> {
    const directory = directories.get(server.url)
    if (directory === undefined) throw new Error('inTime needs a server of startWithLog')
    const timeouts = () => linesOf(directory, 'hook_timeout')
    const before = timeouts().length
    const checkLog = () => expect(timeouts().slice(before), 'a hook ran out of time').toEqual([])
    let isDone = false
    const watch = async () => {
        while (!isDone) {
            checkLog()
            await setTimeout(25)
        }
    }
    const running = withLog(server, run).finally(() => {
        isDone = true
    })
    const [result] = await Promise.all([running, watch()])
    checkLog()
    return result
}

/** The lines about `after` hooks that did not run to their end. The names of some settings also start with `after_hook`. */
export const failedHooksOf = (directory: string) =>
    linesWith(directory, line => /\bafter_hooks?_(failed|lost|dropped|skipped)\b/.test(line))
