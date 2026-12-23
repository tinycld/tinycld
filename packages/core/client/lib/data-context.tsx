import { FerrobaseProvider } from '@ferrobase/client/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { currentDb, type Db, subscribeDb } from '@tinycld/core/client/lib/data'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { carryIntoOverlays } from '@tinycld/core/client/ui/overlay/carried-contexts'
import { createContext, type ReactNode, useContext, useSyncExternalStore } from 'react'

// For the screens above the sign-in. It never holds the answer of a route for a signed-in user.
const publicQueryClient = createQueryClient()

/** `useMutation` and `useQuery` for the screens that work with no user. The root layout has it. */
export function PublicDataProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={publicQueryClient}>{children}</QueryClientProvider>
}

const DbContext = createContext<Db | null>(null)

/** The `Db` that the component belongs to, also after another one took its place. Null above `DataProvider`. */
export const useDb = (): Db | null => useContext(DbContext)

/**
 * `fetch` for the routes of the packages, as the user of the screen. After a change of the user it rejects with the code
 * `other_user`, also for a mutation that began before the change. It works only below `DataProvider`.
 *
 *     const serverFetch = useServerFetch()
 *     const response = await serverFetch('/api/pkg/notes/export', { method: 'POST' })
 */
export function useServerFetch(): ServerFetch {
    const db = useDb()
    if (db === null) throw new Error('useServerFetch needs a DataProvider above it')
    return db.fetch
}

/** `DataProvider` for one `Db`. Only the tests use it alone. */
export function DbProvider({ db, children }: { db: Db; children?: ReactNode }) {
    return (
        <DbContext value={db}>
            <QueryClientProvider client={db.queryClient}>
                <FerrobaseProvider value={db.context}>{children}</FerrobaseProvider>
            </QueryClientProvider>
        </DbContext>
    )
}

// A dialog of a page reads and writes records too. Above `DataProvider` a layer has nothing to carry.
carryIntoOverlays(DbContext, ({ value, children }) =>
    value === null ? children : <DbProvider db={value}>{children}</DbProvider>
)

/**
 * Gives the records of the signed-in user to `children`, and renders nothing while nobody is signed in. The hooks that
 * read records work only below it. Another user, or another server, gets new children, so no state of a screen stays.
 */
export function DataProvider({ children }: { children: ReactNode }) {
    const db = useSyncExternalStore(subscribeDb, currentDb, currentDb)
    if (db === null) return null
    return (
        <DbProvider key={db.key} db={db}>
            {children}
        </DbProvider>
    )
}
