import { FerrobaseProvider } from '@ferrobase/client/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { currentDb, subscribeDb } from '@tinycld/core/lib/data'
import { createQueryClient } from '@tinycld/core/lib/query-client'
import { type ReactNode, useSyncExternalStore } from 'react'

// For the screens above the sign-in. It never holds the answer of a route for a signed-in user.
const publicQueryClient = createQueryClient()

/** `useMutation` and `useQuery` for the screens that work with no user. The root layout has it. */
export function PublicDataProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={publicQueryClient}>{children}</QueryClientProvider>
}

/**
 * Gives the records of the signed-in user to `children`, and renders nothing while nobody is signed in. The hooks that
 * read records work only below it. Another user, or another server, gets new children, so no state of a screen stays.
 */
export function DataProvider({ children }: { children: ReactNode }) {
    const db = useSyncExternalStore(subscribeDb, currentDb, currentDb)
    if (db === null) return null
    return (
        <QueryClientProvider key={db.key} client={db.queryClient}>
            <FerrobaseProvider value={db.context}>{children}</FerrobaseProvider>
        </QueryClientProvider>
    )
}
