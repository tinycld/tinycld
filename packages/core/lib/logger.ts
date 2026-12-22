type LogLevel = 'debug' | 'info' | 'warn' | 'error'

type Extra = Record<string, unknown>

// Until the error reports arrive (Task 18), each build writes to the console, also a release.
function write(level: LogLevel, context: string, detail: unknown, extra?: Extra): void {
    const values = extra === undefined ? [detail] : [detail, extra]
    console[level](`[${context}]`, ...values)
}

/**
 * The one log of client code. `context` is a short fixed name with dots, because the error reports group on it, and
 * `extra` holds the values that change.
 *
 *     log.debug('mail.compose', 'draft saved', { draftId })
 *     log.error('mail.send', err, { messageId })
 */
export const log = {
    debug: (context: string, message: string, extra?: Extra) =>
        write('debug', context, message, extra),
    info: (context: string, message: string, extra?: Extra) =>
        write('info', context, message, extra),
    warn: (context: string, message: string, extra?: Extra) =>
        write('warn', context, message, extra),
    /** Takes the error itself, not its message, so that the stack stays. */
    error: (context: string, error: unknown, extra?: Extra) =>
        write('error', context, error, extra),
}
