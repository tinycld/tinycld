import type { AddressLookup } from '@tinycld/core/server/addressbook/registry'

interface AddressLog {
    warn(context: string, message: string, extra?: unknown): void
}

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const lookups = new Map<string, AddressLookup>()
// A public module cannot reach `ferrobase:server`, so core gives its log when its server code loads
let log: AddressLog | undefined

export function setAddressLog(given: AddressLog): void {
    log = given
}

export const addressLog = (): AddressLog | undefined => log

export function addLookup(pkg: string, lookup: AddressLookup): void {
    if (lookups.has(pkg)) throw new Error(`addressbook: ${pkg} is registered`)
    lookups.set(pkg, lookup)
}

export const allLookups = (): [pkg: string, lookup: AddressLookup][] => [...lookups]
