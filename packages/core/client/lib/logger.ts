import { getCoreConfigOptional, type LogLevel } from '@tinycld/core/client/lib/core-config'
import { isReporting, report } from '@tinycld/core/client/lib/sentry'

declare const __DEV__: boolean

type Extra = Record<string, unknown>

const SEVERITY: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

const isEvent = (level: LogLevel): boolean =>
    SEVERITY[level] >= SEVERITY[getCoreConfigOptional()?.logLevel ?? 'warn']

// A release writes an error only when nothing sends it, so that it does not go away without a trace
const showsInConsole = (level: LogLevel): boolean =>
    __DEV__ || (level === 'error' && !isReporting())

function write(level: LogLevel, context: string, detail: unknown, extra?: Extra): void {
    if (showsInConsole(level)) {
        const values = extra === undefined ? [detail] : [detail, extra]
        console[level](`[${context}]`, ...values)
    }
    report({ level, context, detail, extra, isEvent: level === 'error' || isEvent(level) })
}

/**
 * The one log of client code. `context` is a short fixed name with dots, because the error reports group on it, and
 * `extra` holds the values that change.
 *
 *     log.debug('mail.compose', 'draft saved', { draftId })
 *     log.error('mail.send', err, { messageId })
 *
 * Each call is a breadcrumb of the later reports. An error, and a call at or above the level of the config (`warn`), is
 * also a report. The reports are on when the server gives a DSN (`lib/error-reports`).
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
