import { onOtherTabChange } from '@tinycld/core/client/internal/lib/other-tabs'
import {
    hostOf,
    normalizeAddress,
    requireAddress,
    usableAddress,
} from '@tinycld/core/client/internal/lib/server-origin'
import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'

export const MAX_SAVED_SERVERS = 10

const STORE_NAME = 'tinycld_servers'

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

export const savedServer = (origin: string): SavedServer => ({ origin, label: hostOf(origin) })

// The active server stays, also when it is the oldest: the list must show the server that the user is on.
function trimToCap(servers: SavedServer[], active: string | null): SavedServer[] {
    const surplus = servers.length - MAX_SAVED_SERVERS
    if (surplus <= 0) return servers
    const dropped = new Set(servers.filter(({ origin }) => origin !== active).slice(0, surplus))
    return servers.filter(server => !dropped.has(server))
}

const originIn = (value: unknown) => (typeof value === 'string' ? usableAddress(value) : null)

// A damaged entry must not take the other servers of the user with it
function readSaved(saved: unknown, current: ServersState): ServersState {
    if (typeof saved !== 'object' || saved === null) return current
    const { servers, active: savedActive } = saved as { servers?: unknown; active?: unknown }
    const entries: ({ origin?: unknown } | null)[] = Array.isArray(servers) ? servers : []
    const active = originIn(savedActive)
    const origins = new Set([...entries.map(entry => originIn(entry?.origin)), active])
    origins.delete(null)
    const valid = [...origins].flatMap(origin => (origin === null ? [] : savedServer(origin)))
    return { servers: trimToCap(valid, active), active }
}

/** The servers that the user connected to on this device. It holds addresses only, never a token. */
export const useServersStore = create<ServersState>()(
    persist((): ServersState => ({ servers: [], active: null }), {
        name: STORE_NAME,
        storage: asyncStorage,
        merge: readSaved,
    })
)

// Without this, the next change in this tab writes its old list over the one of the other tab
onOtherTabChange(key => {
    if (key === STORE_NAME) void useServersStore.persist.rehydrate()
})

export const readServers = () => useServersStore.getState().servers

function save(address: string, activeAfter: (origin: string) => string | null): string {
    const origin = requireAddress(address)
    const { servers } = useServersStore.getState()
    const active = activeAfter(origin)
    const isKnown = servers.some(server => server.origin === origin)
    const next = isKnown ? servers : trimToCap([...servers, savedServer(origin)], active)
    useServersStore.setState({ servers: next, active })
    return origin
}

/**
 * Saves a server and gives its origin. A full list drops the oldest one. It throws a text for the user when the app
 * refuses the address.
 */
export const addServer = (address: string) => save(address, () => useServersStore.getState().active)

/** False when the server is new and a saved one would have to go for it. */
export const hasSpaceFor = (origin: string): boolean =>
    readServers().length < MAX_SAVED_SERVERS ||
    readServers().some(server => server.origin === origin)

/** As `addServer`, for an address that the user did not type: a full list stays as it is. */
export function addServerIfSpace(address: string): void {
    if (readServers().length < MAX_SAVED_SERVERS) addServer(address)
}

/** Saves a server and makes the native app use it. With null the app has no server, and the saved ones stay. */
export function setActiveServer(address: string | null): void {
    if (address === null) useServersStore.setState({ active: null })
    else save(address, origin => origin)
}

/**
 * Takes a server from the list. When it was the active one, no other server becomes active: the user must not type a
 * password for a server that the user did not choose. A user removes a server with `forgetServer` of `lib/session`,
 * which ends the session first.
 */
export function removeServer(address: string): void {
    const origin = normalizeAddress(address)
    const { servers, active } = useServersStore.getState()
    useServersStore.setState({
        servers: servers.filter(server => server.origin !== origin),
        active: active === origin ? null : active,
    })
}

export function isSameServer(a: string, b: string): boolean {
    const origin = normalizeAddress(a)
    return origin !== null && origin === normalizeAddress(b)
}
