import { addressLog, allLookups } from '@tinycld/core/server/internal/addressbook/entries'

export { type AddressLookup, provideAddressLookup } from './registry'

// Without the text of the error, because that can have the address
const kindOfError = (error: unknown) => ({
    error: error instanceof Error ? error.name : typeof error,
    code: error instanceof Error && 'code' in error ? error.code : undefined,
})

/**
 * Is `email` in an address book of the user, in any package? `null`: no package keeps an address book, or a lookup
 * failed and no other one has the address. It is not "no".
 *
 * Call it only in a job or an `after` hook. A lookup reads with the `db` of its package, which is not there in a `before`
 * hook, a route or a function: the answer is then `null`.
 */
export async function isKnownAddress(userId: string, email: string): Promise<boolean | null> {
    const address = email.trim().toLowerCase()
    const lookups = allLookups()
    if (address === '' || lookups.length === 0) return null
    const answers = await Promise.all(
        lookups.map(async ([pkg, lookup]) => {
            try {
                return await lookup(userId, address)
            } catch (error) {
                addressLog()?.warn('addressbook.lookup', 'a lookup of an address failed', {
                    package: pkg,
                    ...kindOfError(error),
                })
                return null
            }
        })
    )
    if (answers.includes(true)) return true
    return answers.includes(null) ? null : false
}
