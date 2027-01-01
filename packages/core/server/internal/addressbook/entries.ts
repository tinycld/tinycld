import type { AddressLookup } from '@tinycld/core/server/addressbook/registry'

interface AddressCore {
    log: { warn(context: string, message: string, extra?: unknown): void }
    /** A read with the `db` of core: it throws `unavailable_here` in each place where a lookup cannot read. */
    checkPlace(): Promise<void>
}

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const lookups = new Map<string, AddressLookup>()
let isLoaded = false
// A public module cannot reach `ferrobase:server`, so core gives these when its server code loads
let core: AddressCore | undefined

export function setAddressCore(given: AddressCore): void {
    core = given
}

export function addressCore(): AddressCore {
    if (!core) throw new Error('addressbook: the server code of core is not loaded')
    return core
}

export function addLookup(pkg: string, lookup: AddressLookup): void {
    if (isLoaded) throw new Error(`${pkg}: give the lookup while the server code loads`)
    if (lookups.has(pkg)) throw new Error(`addressbook: ${pkg} is registered`)
    lookups.set(pkg, lookup)
}

/** It ends the registration. */
export function allLookups(): [pkg: string, lookup: AddressLookup][] {
    isLoaded = true
    return [...lookups]
}
