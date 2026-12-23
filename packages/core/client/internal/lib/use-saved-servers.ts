import { switchToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { type SavedServer, savedServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { forgetServer } from '@tinycld/core/client/lib/session'

// A web page never saves its own server, but the list must show the server that the user is on.
function withActive(servers: SavedServer[], active: string | null): SavedServer[] {
    if (active === null || servers.some(server => server.origin === active)) return servers
    return [savedServer(active), ...servers]
}

/** The saved servers, with the current one, and what a user can do with them. */
export function useSavedServers() {
    const saved = useServersStore(state => state.servers)
    const activeOrigin = useServerAddress()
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
