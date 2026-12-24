import { isTermsVersion } from '@tinycld/core/shared/internal/lib/terms'

const PACKAGE_NAME = /^[a-z][a-z0-9-]*$/

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const versions = new Map<string, string>()
let isLoaded = false

export function addTerms(name: string, version: string): void {
    if (isLoaded) throw new Error(`terms: give the terms of ${name} while the server code loads`)
    if (!PACKAGE_NAME.test(name)) throw new Error(`terms: '${name}' is no name of a package`)
    if (versions.has(name)) throw new Error(`terms: the terms of ${name} are registered`)
    // The build of a package does not check its types
    if (!isTermsVersion(version)) {
        throw new Error(
            `terms: the version of ${name} must be a text of 1 to 50 letters, digits, '.', '_' or '-'`
        )
    }
    versions.set(name, version)
}

/**
 * The present version of the terms of each package that has terms. Call it only in a hook, a route or a job. It ends the
 * registration, so a call at the top of a file makes the `provideTerms` of the next package fail.
 */
export function serverTerms(): ReadonlyMap<string, string> {
    isLoaded = true
    return versions
}
