import { schemas } from 'ferrobase:packages/schemas'
import {
    type Connection,
    connect,
    type FerrobaseCollection,
    FerrobaseError,
    writeMutations,
} from '@ferrobase/client'
import { createFerrobaseContext, type FerrobaseContextValue } from '@ferrobase/client/react'
import { type CollectionHandle, ferrobaseSchema } from '@ferrobase/client/schema'
import type { Collection, MutationFnParams } from '@tanstack/db'
import type { QueryClient } from '@tanstack/react-query'
import { clientBuild } from '@tinycld/core/client/internal/lib/client-build'
import { watchLostWrites } from '@tinycld/core/client/internal/lib/lost-writes'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { noteBatchError } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { type ServerFetch, serverFetchOf } from '@tinycld/core/client/lib/server-fetch'
import { currentSession, type Session, subscribeSession } from '@tinycld/core/client/lib/session'
import {
    recordServerResult,
    resetServerReachable,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import appUsers from '@tinycld/core/schema/users'

/** The connection and the records of one signed-in user. */
export interface Db {
    /** Another value for each `Db`. Two servers can have a user with the same id. */
    readonly key: string
    /** The origin of the server. */
    readonly url: string
    readonly userId: string
    /** The `Auth` of the session. It can have another user later, so a component uses `useAccountStep()`. */
    readonly auth: Session['auth']
    /** The value of `FerrobaseProvider`. */
    readonly context: FerrobaseContextValue
    readonly connection: Connection
    /** The answers of the routes for this user. */
    readonly queryClient: QueryClient
    /** Sends a request to a route as this user, and never as another one. */
    readonly fetch: ServerFetch
    /** The user signed out, or another user or server took the place of this one. */
    readonly isClosed: boolean
    /** Aborts in the call that closes this `Db`. Work that can last long, such as an upload, ends with it. */
    readonly closed: AbortSignal
    /**
     * Closes the connection and drops each record of the user from memory, also under a mounted live query. Each mutation
     * that runs or waits then ends with an error.
     */
    close(): void
}

interface Origin {
    connection: Connection
    /** `<package>/<collection>`, or the bare name for a collection of Ferrobase. */
    address: string
    fields: ReadonlySet<string>
}

// The handle of `useUsers`: a second handle for `users` would take the collection away from the first one
const builtins: Readonly<Record<string, CollectionHandle>> = {
    ...ferrobaseSchema.collections,
    users: appUsers.users,
}

// A mutation knows only its collection. This tells `writeBatch` where the collection belongs.
const origins = new WeakMap<object, Origin>()

/** The server refused the token of the socket, or ended its session. */
const SESSION_CLOSE_CODES: ReadonlySet<number> = new Set([4002, 4003])

/**
 * Interim of G163, remove at the pin: the client library signs the user out at a late close of a socket, also when that
 * socket had an earlier session. This listener runs before the one of the library, and takes the code from such a close.
 * The connection then ends, or connects again, as after a lost network.
 */
function socketOf(auth: Session['auth']) {
    return (url: string): WebSocket => {
        const socket = new WebSocket(url)
        const sessionId = auth.session?.id
        // An impersonation has a session of its own, and `auth.session` stays the one of the superuser
        const { impersonating } = auth
        const isPresent = () =>
            auth.session?.id === sessionId && auth.impersonating === impersonating
        socket.addEventListener('close', event => {
            if (!SESSION_CLOSE_CODES.has(event.code) || isPresent()) return
            Object.defineProperty(event, 'code', { value: undefined })
        })
        return socket
    }
}

let opened = 0

/**
 * Opens a connection for the user of `session`. It has no offline queue: with one, a write settles when the device
 * stored it, and a refusal of the server does not reach the form.
 */
export function openDb({ url, auth }: Pick<Session, 'url' | 'auth'>, userId: string): Db {
    const connection = connect({
        ...clientBuild(),
        url: `${url.replace(/^http/, 'ws')}/ws`,
        auth,
        webSocketFactory: socketOf(auth),
        // Only the code: the message can name what the user has in a record
        onProtocolError: ({ code }) =>
            log.warn('core.data.connection', 'the connection reported an error', { code }),
    })
    connection.onReady?.(() => recordServerResult(null))
    const stores = new Map<string, FerrobaseCollection<CollectionHandle>>()
    watchLostWrites(connection, address => stores.get(address))

    const queryClient = createQueryClient()
    const made = new Set<Collection>()
    const context = createFerrobaseContext(connection, userId, { schemas, builtins })

    function collection<C extends CollectionHandle>(options: { package?: string; collection: C }) {
        const found = context.collection(options)
        const store = found as unknown as Collection
        if (!made.has(store)) {
            made.add(store)
            const { name, compiled } = options.collection
            const address = options.package === undefined ? name : `${options.package}/${name}`
            const fields = new Set(Object.keys(compiled.fields))
            origins.set(store, { connection, address, fields })
            stores.set(address, found as unknown as FerrobaseCollection<CollectionHandle>)
        }
        return found
    }

    // Through `collection`, so that `writeBatch` and `close` know this one too
    function collectionByName(address: string) {
        if (context.collectionByName(address) === undefined) return undefined
        const [name, inPackage] = address.split('/')
        return inPackage === undefined
            ? collection({ collection: builtins[name] })
            : collection({ package: name, collection: schemas[name].collections[inPackage] })
    }

    let isClosed = false
    const closing = new AbortController()
    function close(): void {
        if (isClosed) return
        isClosed = true
        closing.abort()
        connection.close()
        // Not `queryClient.clear()`: it forgets the mutations that wait for their turn, and those would never end.
        // `useMutation` ends each of them with `other_user` and does not run its work. For a mutation that runs already,
        // the closed connection refuses its writes, and `fetch` refuses its route calls when the user is another one.
        queryClient.getQueryCache().clear()
        // A closed connection keeps its rows, and a mounted live query keeps its own copy of them
        for (const store of made) {
            store
                .cleanup({ dependents: true })
                .catch((error: unknown) => log.error('core.data.close', error))
        }
        made.clear()
    }

    opened += 1
    return {
        key: `${userId}-${opened}`,
        url,
        userId,
        auth,
        context: { connection, userId, collection, collectionByName },
        connection,
        queryClient,
        fetch: serverFetchOf({ auth, userId }),
        get isClosed() {
            return isClosed
        },
        closed: closing.signal,
        close,
    }
}

/** The mutation function of a transaction over collections of one `Db`: one request, which saves all rows or none. */
export async function writeBatch(params: MutationFnParams): Promise<void> {
    const batch = params.transaction.mutations.map(({ collection }) => origins.get(collection))
    const connection = batch[0]?.connection
    if (connection === undefined) {
        throw new FerrobaseError(
            'unregistered_collection',
            'atomic takes only collections of usePackage(name).collection(handle)'
        )
    }
    try {
        await writeMutations(connection)(params)
    } catch (error) {
        if (error instanceof FerrobaseError && error.field !== undefined) {
            // The field can be a path in a column, such as `fields.name` in a JSON column
            const [column] = error.field.split('.')
            const owners = batch.flatMap(origin =>
                origin?.fields.has(column) ? [origin.address] : []
            )
            noteBatchError(error, new Set(owners))
        }
        throw error
    }
}

type Auth = Session['auth']

let db: Db | null = null
/** Takes the place of `db`, whose connection the server refused, as soon as its own connection is open. */
let successor: Db | null = null
let followedAuth: Auth | null = null
let followedUrl: string | null = null
let stopFollowing: (() => void) | undefined
const listeners = new Set<() => void>()

/**
 * The user whose records the connection of `auth` gives. During an impersonation that is the target, but `auth.user`
 * (so also `useAuth().user`) stays the superuser, and so does the token of `auth.fetch`. A route would then answer for
 * another user than the rows on the screen, so `Db.fetch` rejects with the code `impersonating` until it ends.
 */
function dataUserOf(auth: Auth | null): string | null {
    if (auth?.state !== 'signedIn') return null
    return (auth.impersonating ?? auth.user)?.id ?? null
}

/** Makes `db` the one of the user of the current session. The old one is closed before anything else happens. */
function followUser(): void {
    const userId = dataUserOf(followedAuth)
    if (userId === (db?.userId ?? null)) return
    closeDb()
    const session = currentSession()
    try {
        if (session !== null && userId !== null) db = openDb(session, userId)
    } finally {
        notify()
    }
}

function notify(): void {
    for (const listener of [...listeners]) {
        try {
            listener()
        } catch (error) {
            // One of them takes the content of the old user out of a store, so a failure must not stop the others
            log.error('core.data.listener', error)
        }
    }
}

/** `to` is the connection of the same user that takes the place of `from`, or null when nothing does. */
type DbReplaced = (from: Connection, to: Connection | null) => void

const replacedListeners = new Set<DbReplaced>()

/**
 * For what lives on a connection outside this file, as the rooms of the live documents (which this file must not
 * import: they are not in the first bundle). It is called before the old connection closes. With a `to`, the user and
 * the server are the same, so work can go over to it. With null, nothing of the user can go over.
 */
export function onDbReplaced(listener: DbReplaced): void {
    replacedListeners.add(listener)
}

function tellReplaced(from: Connection, to: Connection | null): void {
    for (const listener of replacedListeners) {
        try {
            listener(from, to)
        } catch (error) {
            // The old connection must close also then
            log.error('core.data.replaced', error)
        }
    }
}

/** `db` is null before anything can fail, so a closed `Db` is never the current one. */
function closeDb(): void {
    const closing = [db, successor]
    db = null
    successor = null
    for (const old of closing) {
        if (old === null) continue
        tellReplaced(old.connection, null)
        old.close()
    }
}

// A replaced `Auth` still says `signedIn` and holds a token. If its connection asked for a new token while the new `Auth`
// does the same, the server could end the session, so the connection closes in this same call.
function followSession(): void {
    const session = currentSession()
    const auth = session?.auth ?? null
    if (auth === followedAuth) return
    stopFollowing?.()
    const hadDb = db !== null
    closeDb()
    followedAuth = auth
    const url = session?.url ?? null
    if (url !== followedUrl) resetServerReachable()
    followedUrl = url

    stopFollowing = auth?.subscribe(followUser)
    followUser()
    if (hadDb && db === null) notify()
}

/**
 * Connects the same user again after the server refused the version of the app (close 4005), because a refused connection
 * never opens again. The screens start again with a new `Db`, so it takes the place of the old one only when it is
 * connected: the server can refuse it too. In each other case, and while the new one still tries, it does nothing.
 */
export function reopenStaleDb(): void {
    const session = currentSession()
    if (session === null || db?.connection.status() !== 'stale') return
    if (successor !== null && successor.connection.status() !== 'stale') return
    successor?.close()
    const next = openDb(session, db.userId)
    successor = next
    const stopWaiting = next.connection.onReady?.(() => {
        stopWaiting?.()
        if (successor !== next) return
        const refused = db
        db = next
        successor = null
        // Before the screens learn of the new `Db`, so that they find what went over
        if (refused !== null) {
            tellReplaced(refused.connection, next.connection)
            refused.close()
        }
        notify()
    })
}

/** The `Db` of the signed-in user of the current server, or null. Another user, or another server, gives another one. */
export const currentDb = (): Db | null => db

/** Calls `listener` when `currentDb()` changes. */
export function subscribeDb(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

followSession()
subscribeSession(followSession)
