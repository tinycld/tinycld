import { isLeaving, removalEnd } from '@tinycld/core/client/internal/lib/leaving-servers'
import { pageOrigin } from '@tinycld/core/client/internal/lib/page-origin'
import {
    normalizeAddress,
    requireAddress,
    usableAddress,
} from '@tinycld/core/client/internal/lib/server-origin'
import { getResolvedAddress, probeServer } from '@tinycld/core/client/lib/server-address'
import {
    addServer,
    addServerIfSpace,
    hasSpaceFor,
    setActiveServer,
} from '@tinycld/core/client/lib/servers'
import { UserError } from '@tinycld/core/client/lib/user-error'

// A browser cannot read the storage of another origin, so a page knows only the servers that this browser opened from
// it. A switch from A to B names A in the address of B, and B saves A. After one trip, each lists the other.

const HANDOFF_PARAM = 'from-server'

/** The address that a switch on web opens: the target, with the name of the server that the user leaves. */
export function switchUrlFor(target: string, current: string | null): string {
    if (current === null) return target
    const url = new URL(target)
    url.searchParams.set(HANDOFF_PARAM, current)
    return url.toString()
}

/** Native changes the server in the running app. Web opens the other server, where the user may have to sign in. */
export const canSwitchInPlace = () => pageOrigin() === null

/**
 * Goes to a saved server. Each server keeps its session. False for a server that goes out of the list: its removal
 * signs the user out there, and at the end of it the user would be on no server.
 */
export function switchToServer(address: string): boolean {
    const origin = requireAddress(address)
    if (isLeaving(origin)) return false
    if (canSwitchInPlace()) {
        setActiveServer(origin)
        return true
    }
    // A link, not `location.assign`: the pages of the server send no referrer, and `handoffOrigin` needs the origin
    const link = document.createElement('a')
    link.href = switchUrlFor(origin, pageOrigin())
    link.referrerPolicy = 'origin'
    link.click()
    return true
}

/**
 * Saves a server that the user typed and goes to it. It rejects with a text for the user. Only native asks the server
 * first: the policy of a web page refuses that request, and the user sees in the tab what the address opens.
 */
export async function connectToServer(address: string): Promise<void> {
    const origin = requireAddress(address)
    // The removal would take the server from the list again
    await removalEnd(origin)
    if (canSwitchInPlace()) await probeServer(origin)
    else addServer(origin)
    switchToServer(origin)
}

/**
 * Goes to the server that an app link names, after the user agreed to it (`useLinkServer`). The server must answer as a
 * TinyCld server. It rejects with a text for the user. The user did not type the address, so it never takes the place of
 * a saved server. `isWanted` tells after the answer if the user still waits for it.
 */
export async function openLinkServer(origin: string, isWanted: () => boolean): Promise<void> {
    await removalEnd(origin)
    if (!hasSpaceFor(origin)) {
        const text = 'Your list of servers is full. Remove a server, then open the link again.'
        throw new UserError(text)
    }
    const before = getResolvedAddress()
    await probeServer(origin)
    // The answer can take seconds. Another server that the user chose meanwhile is the newer wish.
    if (isWanted() && getResolvedAddress() === before) setActiveServer(origin)
}

/**
 * The server that a page load came from, or null. The referrer must agree with the parameter: a link in another place
 * cannot add a server that the user never came from.
 */
export function handoffOrigin(href: string, referrer: string): string | null {
    const page = new URL(href)
    const from = usableAddress(page.searchParams.get(HANDOFF_PARAM) ?? '')
    if (from === null || from === page.origin) return null
    return from === normalizeAddress(referrer) ? from : null
}

/**
 * Saves the server that this page load came from, and takes its name out of the address bar. The root layout calls it
 * at module scope, before One reads the address.
 *
 * Accepted risk (owner decision 2026-12-22): it asks no question, so any https site can put itself in the list with a
 * link that has `from-server`. No credential goes to that site, and the app does not switch to it.
 *
 * The address never takes the place of a server that the user has.
 */
export function acceptServerHandoff(): void {
    if (pageOrigin() === null) return
    const url = new URL(globalThis.location.href)
    if (!url.searchParams.has(HANDOFF_PARAM)) return
    const from = handoffOrigin(url.href, document.referrer)
    url.searchParams.delete(HANDOFF_PARAM)
    history.replaceState(history.state, '', url)
    if (from !== null) addServerIfSpace(from)
}
