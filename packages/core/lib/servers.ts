import { hostOf, normalizeAddress } from '@tinycld/core/lib/server-origin'
import { asyncStorage, create, persist } from '@tinycld/core/lib/store'

export const MAX_SAVED_SERVERS = 10

export interface SavedServer {
    origin: string
    /** Host and port, which is what the user typed. */
    label: string
}

interface ServersState {
    /** Oldest first. */
    servers: SavedServer[]
    /** The server that the native app uses. It is always in `servers`. A web page uses its own origin. */
    active: string | null
}

/** The servers that the user connected to on this device. It holds addresses only, never a token. */
export const useServersStore = create<ServersState>()(
    persist((): ServersState => ({ servers: [], active: null }), {
        name: 'tinycld_servers',
        storage: asyncStorage,
    })
)

export const savedServer = (origin: string): SavedServer => ({ origin, label: hostOf(origin) })

export const readServers = () => useServersStore.getState().servers

function originOf(address: string): string {
    const origin = normalizeAddress(address)
    if (origin === null) throw new Error('That is not a server address.')
    return origin
}

// The active server stays, also when it is the oldest: the list must show the server that the user is on.
function trimToCap(servers: SavedServer[], active: string | null): SavedServer[] {
    const surplus = servers.length - MAX_SAVED_SERVERS
    if (surplus <= 0) return servers
    const dropped = new Set(servers.filter(({ origin }) => origin !== active).slice(0, surplus))
    return servers.filter(server => !dropped.has(server))
}

function save(address: string, activeAfter: (origin: string) => string | null): string {
    const origin = originOf(address)
    const { servers } = useServersStore.getState()
    const active = activeAfter(origin)
    const isKnown = servers.some(server => server.origin === origin)
    const next = isKnown ? servers : trimToCap([...servers, savedServer(origin)], active)
    useServersStore.setState({ servers: next, active })
    return origin
}

/** Saves a server and gives its origin. It throws when the text is no address. */
export const addServer = (address: string) => save(address, () => useServersStore.getState().active)

/** Saves a server and makes the native app use it. With null the app has no server, and the saved ones stay. */
export function setActiveServer(address: string | null): void {
    if (address === null) useServersStore.setState({ active: null })
    else save(address, origin => origin)
}

/**
 * Takes a server from the list. When it was the active one, the last server of the list becomes active. The session of
 * the server stays on the device: a user removes a server with `forgetServer` of `lib/session`.
 */
export function removeServer(address: string): void {
    const origin = normalizeAddress(address)
    const { servers, active } = useServersStore.getState()
    const remaining = servers.filter(server => server.origin !== origin)
    useServersStore.setState({
        servers: remaining,
        active: active === origin ? (remaining.at(-1)?.origin ?? null) : active,
    })
}

export function isSameServer(a: string, b: string): boolean {
    const origin = normalizeAddress(a)
    return origin !== null && origin === normalizeAddress(b)
}
