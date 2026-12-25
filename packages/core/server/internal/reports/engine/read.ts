import type { Statement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'

export interface ReadOptions {
    /** The time for the work of the statement. */
    readonly timeoutMs: number
    readonly signal?: AbortSignal
}

export interface StreamOptions extends ReadOptions {
    /** The most rows of one batch. */
    readonly batch: number
}

/** One read of the engine: all its statements see the same rows, and only those of the reader. */
export interface Read {
    all<R>(statement: Statement, options: ReadOptions): Promise<R[]>
    /** The rows of one statement in batches. */
    stream<R>(statement: Statement, options: StreamOptions): AsyncIterable<R[]>
    /** The addresses of the collections that the statements read so far. */
    collections(): string[]
}

export type FailureCode = 'amount_too_large' | 'too_many_rows' | 'too_slow' | 'failed'

/** A statement that failed. No text of SQLite is in the message, because a user can see it. The log has the cause. */
export class ReadFailure extends Error {
    readonly code: FailureCode

    constructor(code: FailureCode, cause: unknown) {
        super(`the report cannot be read: ${code}`, { cause })
        this.code = code
    }
}
