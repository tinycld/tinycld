const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy', 'transaction_closed'])

/** Whether a limit of time ended the read or the write, so that it can pass later. */
export const isPassing = (error: unknown) => PASSING_CODES.has(kindOfError(error).code ?? '')

/** Whether the server refused a read because its rows have more bytes than one read may give: 4 MiB in a job. */
export const isReadTooLarge = (error: unknown) => kindOfError(error).code === 'result_too_large'

/**
 * What the log gets of an error of a package. Its text can have a value of a record, and a user can cause it as often
 * as they want.
 */
export function kindOfError(error: unknown): { error: string; code?: string } {
    // A package can throw it, and `object` in the log would tell nothing
    if (error === null) return { error: 'null' }
    if (!(error instanceof Error)) return { error: typeof error }
    const { name } = error
    return 'code' in error && typeof error.code === 'string'
        ? { error: name, code: error.code }
        : { error: name }
}
