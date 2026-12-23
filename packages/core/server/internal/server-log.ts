import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { TestServer } from '@ferrobase/client/testing'

/** The most text of the log that the error of a failed start shows. */
const LOG_END = 8192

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
        return await start(program)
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

/** The lines about `after` hooks that did not run to their end. The names of some settings also start with `after_hook`. */
export const failedHooksOf = (directory: string) =>
    linesWith(directory, line => /\bafter_hooks?_(failed|lost|dropped|skipped)\b/.test(line))
