const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy', 'transaction_closed'])

/** Whether a limit of time ended the read or the write, so that it can pass later. */
export const isPassing = (error: unknown) => PASSING_CODES.has(kindOfError(error).code ?? '')

/**
 * What the log gets of an error of a package. Its text can have a value of a record, and a user can cause it as often
 * as they want.
 */
export function kindOfError(error: unknown): { error: string; code?: string } {
    // `rethrowIfMemoryEnded` in `memory-ended.ts` says why: the memory of the call ended
    if (error === null || error === undefined) return { error: 'NoValue' }
    if (!(error instanceof Error)) return { error: typeof error }
    const { name } = error
    return 'code' in error && typeof error.code === 'string'
        ? { error: name, code: error.code }
        : { error: name }
}
