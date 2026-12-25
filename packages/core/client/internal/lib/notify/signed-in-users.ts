import { savedDevice } from '@tinycld/core/client/internal/lib/notify/saved-device'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { readServers } from '@tinycld/core/client/lib/servers'
import { subscribeUsers } from '@tinycld/core/client/lib/session'

const told = new Map<string, string | null>()
subscribeUsers((url, userId) => told.set(url, userId))

/** What the server itself said in this run. Undefined before that. */
export const confirmedUserOn = (url: string): string | null | undefined => told.get(url)

/**
 * The user of a server on this phone, or null. The app asks a server only when the user opens it, so for the others it is
 * the user of the registered phone. Undefined when nobody knows it.
 */
export const userOn = (url: string): string | null | undefined =>
    told.has(url) ? told.get(url) : savedDevice(url)?.user

/** The servers that can have a user on this phone. */
export function knownServers(): string[] {
    const current = getResolvedAddress()
    const urls = new Set(readServers().map(({ origin }) => origin))
    if (current !== null) urls.add(current)
    return [...urls]
}

export const isSignedInHere = (user: unknown): boolean =>
    knownServers().some(url => userOn(url) === user)
