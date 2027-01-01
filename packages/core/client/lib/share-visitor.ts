import { useQuery } from '@tanstack/react-query'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { isSessionStarted, startSession, subscribeSession } from '@tinycld/core/client/lib/session'
import type { ShareVisitorAnswer } from '@tinycld/core/shared/lib/share-visitor'
import { useLayoutEffect, useSyncExternalStore } from 'react'

export type { ShareVisitorAnswer }

export type ShareVisitor = { kind: 'loading' } | { kind: 'anonymous' } | ShareVisitorAnswer

const LOADING: ShareVisitor = { kind: 'loading' }
const ANONYMOUS: ShareVisitor = { kind: 'anonymous' }
/** The page of the link shows more to nobody than the link gives, so it is the answer for each failure. */
const NO_OWN_RIGHT: ShareVisitorAnswer = { kind: 'visitor', role: null, href: null }

// A client of its own: the one of the public pages holds no answer for a signed-in user, and the one of a `Db` can not
// take the place of it under a mounted hook
const visitorQueryClient = createQueryClient()

async function answerOf(ask: () => Promise<ShareVisitorAnswer>): Promise<ShareVisitorAnswer> {
    try {
        return await ask()
    } catch (error) {
        log.warn('core.share-visitor', 'the server did not say who the visitor is', { error })
        return NO_OWN_RIGHT
    }
}

/**
 * Who the visitor of the page of a share link is. `ask` calls the route of the package, as the signed-in user:
 * `currentDb()?.fetch`. It runs only when a user is signed in. `link` is the token of the link: each link and each user
 * has its own answer. It is the one session hook of a public page: it starts the session, with no session it answers
 * `anonymous`, and it needs no `DataProvider`.
 *
 *     const visitor = useShareVisitor(() => askWhoAmI(token), token)
 *     const target = visitor.kind === 'member' ? (visitor.href as Href | null) : null
 *     useLandingRedirect(pageOfThisLink, target)
 */
export function useShareVisitor(
    ask: () => Promise<ShareVisitorAnswer>,
    link: string
): ShareVisitor {
    // A document that loads at a public page has no session: no other part of the app starts it there. Until it has
    // started, "signed out" says nothing
    const isStarted = useSyncExternalStore(subscribeSession, isSessionStarted, isSessionStarted)
    useLayoutEffect(() => startSession(), [])
    const { isLoggedIn, isInitializing, problem } = useAuth({ throwIfAnon: false })
    const db = useSyncExternalStore(subscribeDb, currentDb, currentDb)
    const { data } = useQuery(
        {
            queryKey: ['core.share-visitor', db?.key, link],
            queryFn: () => answerOf(ask),
            enabled: isLoggedIn && db !== null,
            staleTime: Number.POSITIVE_INFINITY,
            gcTime: 0,
            // Offline, the default waits with no end
            networkMode: 'always',
            retry: false,
        },
        visitorQueryClient
    )
    // With no answer of the sign-in server, the page of the link must not wait
    if (problem === 'unreachable') return ANONYMOUS
    if (!isStarted || isInitializing) return LOADING
    if (!isLoggedIn) return ANONYMOUS
    return data ?? LOADING
}
