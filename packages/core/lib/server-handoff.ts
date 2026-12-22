import { log } from '@tinycld/core/lib/logger'
import { pageOrigin } from '@tinycld/core/lib/page-origin'
import { probeServer } from '@tinycld/core/lib/server-address'
import { normalizeAddress } from '@tinycld/core/lib/server-origin'
import { addServer, setActiveServer } from '@tinycld/core/lib/servers'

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

/** Goes to a saved server. Each server keeps its session. */
export function switchToServer(origin: string): void {
    if (canSwitchInPlace()) {
        setActiveServer(origin)
        return
    }
    // A link, not `location.assign`: the pages of the server send no referrer, and `handoffOrigin` needs the origin
    const link = document.createElement('a')
    link.href = switchUrlFor(origin, pageOrigin())
    link.referrerPolicy = 'origin'
    link.click()
}

/**
 * The server that a page load came from, or null. The referrer must agree with the parameter: a link in another place
 * cannot add a server that the user never came from.
 */
export function handoffOrigin(href: string, referrer: string): string | null {
    const page = new URL(href)
    const from = normalizeAddress(page.searchParams.get(HANDOFF_PARAM) ?? '')
    if (from === null || from === page.origin) return null
    return from === normalizeAddress(referrer) ? from : null
}

/**
 * Saves the server that this page load came from, and takes its name out of the address bar. The root
 * layout calls it at module scope, before One reads the address.
 */
export async function acceptServerHandoff(): Promise<void> {
    if (pageOrigin() === null) return
    const url = new URL(globalThis.location.href)
    if (!url.searchParams.has(HANDOFF_PARAM)) return
    const from = handoffOrigin(url.href, document.referrer)
    url.searchParams.delete(HANDOFF_PARAM)
    history.replaceState(history.state, '', url)
    if (from === null) return
    try {
        // A page that is no TinyCld server cannot put itself in the list
        await probeServer(from)
        addServer(from)
    } catch (error) {
        log.info('core.servers.handoff', 'did not save the previous server', { from, error })
    }
}
