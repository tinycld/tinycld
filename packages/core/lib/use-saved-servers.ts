import { getResolvedAddress, subscribeResolvedAddress } from '@tinycld/core/lib/server-address'
import { switchToServer } from '@tinycld/core/lib/server-handoff'
import { type SavedServer, savedServer, useServersStore } from '@tinycld/core/lib/servers'
import { forgetServer } from '@tinycld/core/lib/session'
import { useSyncExternalStore } from 'react'

// A web page never saves its own server, but the list must show the server that the user is on.
function withActive(servers: SavedServer[], active: string | null): SavedServer[] {
    if (active === null || servers.some(server => server.origin === active)) return servers
    return [savedServer(active), ...servers]
}

/** The saved servers, with the current one, and what a user can do with them. */
export function useSavedServers() {
    const saved = useServersStore(state => state.servers)
    const activeOrigin = useSyncExternalStore(
        subscribeResolvedAddress,
        getResolvedAddress,
        getResolvedAddress
    )
    return {
        servers: withActive(saved, activeOrigin),
        activeOrigin,
        switchTo: switchToServer,
        /**
         * On native it also signs the user out of the server. A web page can do that only for its own server: the
         * session on another one stays.
         */
        remove: forgetServer,
    }
}
