import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** The harness does not give the log of a server, so this program writes it to a file and then is the server. */
export function serverWithLog(directory: string): string {
    const real = process.env.FERROBASE_BIN ?? resolve('../ferrobase/ferrobase')
    const program = join(directory, 'ferrobase')
    const text = `#!/bin/sh\nexec "${real}" "$@" 2>>"${logFile(directory)}"\n`
    writeFileSync(program, text, { mode: 0o755 })
    return program
}

const logFile = (directory: string) => join(directory, 'server.log')

export const logOf = (directory: string) => readFileSync(logFile(directory), 'utf8')

/** The lines of the log that have each of these texts. */
export const linesOf = (directory: string, ...texts: string[]) =>
    logOf(directory)
        .split('\n')
        .filter(line => texts.every(text => line.includes(text)))
