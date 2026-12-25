import { type FailureCode, ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'

interface SqlError {
    readonly code?: unknown
    readonly reason?: unknown
    readonly message: string
}

// Not of the statement: the server is busy or stops, the caller went away, or the code of the engine is wrong
const KEPT = ['server_busy', 'read_expired', 'aborted', 'unavailable_here', 'collection_not_a_peer']

function codeOf({ code, reason, message }: SqlError): FailureCode {
    // SQLite fails a sum with this text. The server refuses a row with a number that JavaScript
    // cannot hold, and Node has a code of its own for it
    const isTooLarge =
        message.includes('integer overflow') ||
        code === 'invalid_row' ||
        code === 'ERR_OUT_OF_RANGE'
    if (isTooLarge) return 'amount_too_large'
    if (code === 'too_many_rows') return 'too_many_rows'
    if (code === 'hook_timeout' && reason === 'read_statement') return 'too_slow'
    return 'failed'
}

/** The error that the engine throws for an error of a statement. */
export function failureOf(error: unknown, signal?: AbortSignal): unknown {
    // With no memory left, the server ends the call, and the error can be null
    if (!(error instanceof Error) || signal?.aborted) return error
    const { code } = error as SqlError
    if (typeof code === 'string' && KEPT.includes(code)) return error
    return new ReadFailure(codeOf(error), error)
}
