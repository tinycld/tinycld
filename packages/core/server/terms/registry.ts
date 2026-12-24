import { addTerms } from '@tinycld/core/server/internal/terms/entries'

/**
 * Tells the server that the owner must accept the terms of the package `pkg` before the app shows it. Call it at the top
 * of the server entry of the package, with the module that the manifest gives to the slot `core.terms`. Terms that are
 * not valid, and a second call for the same package, stop the load of the server code.
 */
export function provideTerms(pkg: string, terms: { version: string }): void {
    addTerms(pkg, terms.version)
}
