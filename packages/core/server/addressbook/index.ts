import { addressCore, allLookups } from '@tinycld/core/server/internal/addressbook/entries'

export { type AddressLookup, provideAddressLookup } from './registry'

const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

// A caller in a wrong place is a programming error. Each other failure gives no answer, and one line in the log.
function noAnswer(pkg: string, error: unknown): null {
    if (codeOf(error) === 'unavailable_here') throw error
    // Without the text of the error, because that can have the address
    addressCore().log.warn('addressbook.lookup', 'a lookup of an address failed', {
        package: pkg,
        error: error instanceof Error ? error.name : typeof error,
        code: codeOf(error),
    })
    return null
}

/**
 * Is `email` in an address book of the user, in any package? `null`: no package keeps an address book, or a lookup
 * failed and no other one has the address. It is not "no".
 *
 * Call it only in a job or an `after` hook. A lookup reads with the `db` of its package, which is not there in a guard,
 * a `before` or `beforeCommit` hook, a route or a function: there the call throws `unavailable_here`. From a route or a
 * function, start a job.
 */
export async function isKnownAddress(userId: string, email: string): Promise<boolean | null> {
    try {
        // With no lookup, only this read can find a wrong place
        await addressCore().checkPlace()
    } catch (error) {
        return noAnswer('core', error)
    }
    const address = email.trim().toLowerCase()
    const lookups = allLookups()
    if (address === '' || lookups.length === 0) return null
    const answers = await Promise.all(
        lookups.map(async ([pkg, lookup]) => {
            try {
                return await lookup(userId, address)
            } catch (error) {
                return noAnswer(pkg, error)
            }
        })
    )
    if (answers.includes(true)) return true
    return answers.includes(null) ? null : false
}
