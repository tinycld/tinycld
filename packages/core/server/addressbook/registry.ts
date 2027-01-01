import { addLookup } from '@tinycld/core/server/internal/addressbook/entries'

/** Is `email` in an address book of the user? The function reads with the `db` of its own package. */
export type AddressLookup = (userId: string, email: string) => Promise<boolean>

/**
 * For a package that keeps an address book. Call it one time, at the top of the server entry of the package. The lookup
 * gets `email` in lower case, with no white space at its ends.
 */
export function provideAddressLookup(pkg: string, lookup: AddressLookup): void {
    addLookup(pkg, lookup)
}
