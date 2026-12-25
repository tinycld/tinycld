import { leaveServer } from '@tinycld/core/client/internal/lib/notify/this-phone'
import { switchToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { type SavedServer, savedServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { forgetServer } from '@tinycld/core/client/lib/session'
import { create } from '@tinycld/core/client/lib/store'

// A web page never saves its own server, but the list must show the server that the user is on.
function withActive(servers: SavedServer[], active: string | null): SavedServer[] {
    if (active === null || servers.some(server => server.origin === active)) return servers
    return [savedServer(active), ...servers]
}

/** The servers that go out of the list now. A server that does not answer takes up to 10 s, and the list shows it. */
export const useLeavingServers = create<{ origins: string[] }>()(() => ({ origins: [] }))

/**
 * On native it also signs the user out of the server, and first takes this phone away from it. A web page can do that
 * only for its own server: the session on another one stays. The server leaves the list also when nobody answers.
 */
export async function removeSavedServer(origin: string): Promise<void> {
    if (useLeavingServers.getState().origins.includes(origin)) return
    useLeavingServers.setState(({ origins }) => ({ origins: [...origins, origin] }))
    try {
        await leaveServer(origin)
        await forgetServer(origin)
    } finally {
        useLeavingServers.setState(({ origins }) => ({
            origins: origins.filter(one => one !== origin),
        }))
    }
}

/** A server that goes out of the list is no way to it: the removal signs the user out there. */
export function switchToSavedServer(origin: string): void {
    if (useLeavingServers.getState().origins.includes(origin)) return
    switchToServer(origin)
}

/** The saved servers, with the current one, and what a user can do with them. */
export function useSavedServers() {
    const saved = useServersStore(state => state.servers)
    const activeOrigin = useServerAddress()
    const leaving = useLeavingServers(state => state.origins)
    return {
        servers: withActive(saved, activeOrigin),
        activeOrigin,
        /** The servers that show "Removing…". */
        leaving,
        switchTo: switchToSavedServer,
        remove: removeSavedServer,
    }
}
