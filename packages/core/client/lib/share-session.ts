import { queryOptions, useQuery } from '@tanstack/react-query'
import { fetchWithCookie } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import {
    answerOrRefusal,
    checkShareAnswer,
    sendShareRequest,
    whenLinkIsGone,
} from '@tinycld/core/client/internal/lib/sharing/share-request'
import { signInFromShare } from '@tinycld/core/client/internal/lib/sharing/sign-in'
import { readVisitorId, saveVisitorId } from '@tinycld/core/client/internal/lib/sharing/visitor-id'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { removeShareToken, setShareToken } from '@tinycld/core/client/lib/share-token'
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'

const HOUR = 60 * 60 * 1000

/** A session lives 12 hours on the server. A tab that stays open gets a new one long before that. */
const RENEW_MS = 6 * HOUR

const sessionSchema = z.object({
    sessionToken: z.string().min(1),
    visitorId: z.string().min(1),
    displayName: z.string(),
    role: z.enum(['viewer', 'commentor', 'editor']),
    target: z.string(),
    name: z.string(),
    mimeType: z.string().optional(),
})

export type ShareSession = z.infer<typeof sessionSchema>

interface ShareSessionOptions {
    /** The path of the route of the package that opens a session, such as `/api/widgets/share/open`. */
    address: string
    /** The token of the link, from the address of the page. */
    token: string
    /** False while the page does not know yet that it needs a session. */
    enabled?: boolean
}

async function openSession(server: string, address: string, token: string): Promise<ShareSession> {
    const response = await sendShareRequest(server, address, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // In the body: an address gets into logs
        body: JSON.stringify({ token, visitorId: readVisitorId(server) }),
    })
    const session = sessionSchema.parse(await (await checkShareAnswer(response)).json())
    saveVisitorId(server, session.visitorId)
    return session
}

const QUERY = 'core.share-session'

const sessionQuery = (server: string | null, address: string, token: string) =>
    queryOptions({
        queryKey: [QUERY, server, address, token],
        queryFn: () =>
            answerOrRefusal(QUERY, () => {
                if (server === null) throw new Error('A share session needs a server')
                return openSession(server, address, token)
            }),
        // A link that is closed stays closed until the next load of the page
        staleTime: ({ state }) => (state.data?.refusal ? Number.POSITIVE_INFINITY : RENEW_MS),
        // The key and the answer have secrets, so they do not stay for long after the page
        gcTime: 60_000,
        // Offline, the default waits with no end
        networkMode: 'always',
        retry: false,
        // A page can take its parts away while there is no session, and draw them again after a failure. With the default,
        // each new mount asks again after an error, and that loop uses up the limit of the server.
        retryOnMount: false,
    })

/**
 * The session of a visitor on a share link. `error` is a `PublicShareError` when the server refused the link. `request`
 * is `fetch` for the public routes of the package on the same server: it waits for the session, sends it, and gets a new
 * one, one time, when the server refuses it. It rejects for an error status, with a `PublicShareError` for 404 and 410.
 *
 *     const { session, request } = useShareSession({ address: '/api/widgets/share/open', token })
 *     const response = await request('/api/widgets/share/photo')
 *
 * All parts of a page that use it with the same link share one session. It needs no user, and does not use the one that
 * is signed in.
 *
 * `signInByLink` is only for the route of the package that ends a sign-in, and answers with the session of
 * `ctx.auth.sessions.start`. It sends `body` as JSON with the session of the link, and signs the visitor in. The path is
 * below that of `address`. It rejects as `request` does, and with `already_signed_in` when a user is signed in.
 *
 *     await signInByLink('/api/widgets/share/verify', { id, code })
 */
export function useShareSession({ address, token, enabled = true }: ShareSessionOptions) {
    const server = useServerAddress()
    const { data, error } = useQuery(
        {
            ...sessionQuery(server, address, token),
            enabled: enabled && server !== null && token !== '',
            refetchInterval: ({ state }) => (state.data?.refusal ? false : RENEW_MS),
        },
        // Not the client of the context: below `DataProvider` it is the one of the signed-in user
        publicQueryClient
    )
    const session = data?.value ?? null
    useCurrentToken(enabled && token !== '', session?.sessionToken ?? null)

    const ask = useCallback(
        async (path: string, init: RequestInit, fetcher?: typeof fetchWithCookie) => {
            const query = sessionQuery(server, address, token)
            const current = async () => {
                const { value, refusal } = await publicQueryClient.fetchQuery(query)
                if (refusal) throw refusal
                return value.sessionToken
            }
            const send = (sessionToken: string) => {
                const headers = new Headers(init.headers)
                headers.set('X-Share-Token', sessionToken)
                return sendShareRequest(server ?? '', path, { ...init, headers }, fetcher)
            }
            const answered = async () => {
                const used = await current()
                const first = await send(used)
                if (first.status !== 401) return checkShareAnswer(first)
                // Another request can have the new session already
                if ((await current()) === used) {
                    await publicQueryClient.fetchQuery({ ...query, staleTime: 0 })
                }
                return checkShareAnswer(await send(await current()))
            }
            // The session has the name of the file
            return whenLinkIsGone(answered(), refusal =>
                publicQueryClient.setQueryData(query.queryKey, { value: null, refusal })
            )
        },
        [server, address, token]
    )
    const request = useCallback(
        (path: string, init: RequestInit = {}): Promise<Response> => ask(path, init),
        [ask]
    )
    const signInByLink = useCallback(
        async (path: string, body: Record<string, unknown>): Promise<void> => {
            if (!isBeside(address, path)) {
                throw new Error('The path of signInByLink must be below the address of the session')
            }
            // A page of a link can have no session of the app yet, and only that tells whether a user is signed in
            startSession()
            const device = currentSession()
            if (device === null) throw new Error('A sign-in needs a server')
            const init = {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            }
            await signInFromShare(device, () => ask(path, init, fetchWithCookie))
        },
        [address, ask]
    )
    return { session, error: data?.refusal ?? error, request, signInByLink }
}

const SEGMENTS = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/

/** `/api/<package>/`: the routes of Ferrobase itself, such as `/api/auth/`, are not those of a package. */
const PACKAGE_FOLDER = /^\/api\/(?!auth\/)[A-Za-z0-9_-]+\//

/** With no `.`, `%`, `?` or second `/`, the path stays among the routes beside `address`, also for a proxy. */
function isBeside(address: string, path: string): boolean {
    const folder = address.slice(0, address.lastIndexOf('/') + 1)
    return (
        PACKAGE_FOLDER.test(folder) &&
        path.startsWith(folder) &&
        SEGMENTS.test(path.slice(folder.length))
    )
}

/** For the requests that no hook makes: see `lib/share-token`. A part that asks for no session must not hide another one. */
function useCurrentToken(isAsking: boolean, sessionToken: string | null) {
    const [holder] = useState(() => Symbol('share session'))
    useEffect(() => {
        if (isAsking) setShareToken(holder, sessionToken)
    }, [holder, isAsking, sessionToken])
    // An effect of its own: with the cleanup in the first one, a new token would lose the place of the holder
    useEffect(() => {
        if (isAsking) return () => removeShareToken(holder)
    }, [holder, isAsking])
}
