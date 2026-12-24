/**
 * The terms of a package: the default export of its module `terms.ts`. The manifest gives the module to the slot
 * `core.terms`, and the server entry gives it to `provideTerms`. So import no client code in that module.
 */
export interface PackageTerms {
    /**
     * A new value asks the owner again, such as `2026-11-01`. 1 to 50 letters, digits, `.`, `_` or `-`, and the first one is
     * a letter or a digit.
     */
    version: string
    /** The text that the owner reads, as Markdown. */
    body: string
}
