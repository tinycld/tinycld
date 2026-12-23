/**
 * What the log gets of an error of a package. Its text can have a value of a record, and a user can cause it as often
 * as they want.
 */
export function kindOfError(error: unknown): { error: string; code?: string } {
    if (!(error instanceof Error)) return { error: typeof error }
    const { name } = error
    return 'code' in error && typeof error.code === 'string'
        ? { error: name, code: error.code }
        : { error: name }
}
