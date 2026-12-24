export type TermsRefusal = 'unknown_package' | 'not_current' | 'already_accepted'

/** The message is for the user. */
export class TermsError extends Error {
    readonly code: TermsRefusal

    constructor(code: TermsRefusal, message: string) {
        super(message)
        this.code = code
    }
}

export interface DecisionInput {
    readonly package: string
    readonly terms_version: string
}

/**
 * Throws a `TermsError` for a decision that the server does not take, also for a decline. `declared` has the present
 * version of each package, and `accepted` is the version of the newest acceptance of this one.
 */
export function checkDecision(
    row: DecisionInput,
    declared: ReadonlyMap<string, string>,
    accepted: string | null
): void {
    const version = declared.get(row.package)
    if (version === undefined) {
        throw new TermsError('unknown_package', 'This app has no terms to accept.')
    }
    // An app that is open since before an update of the server, or a server that is still the old one
    if (version !== row.terms_version) {
        throw new TermsError(
            'not_current',
            'The terms of this app changed. Load the app again, then read the new terms.'
        )
    }
    if (version === accepted) {
        throw new TermsError('already_accepted', 'The terms of this app are accepted already.')
    }
}
