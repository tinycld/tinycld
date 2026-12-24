import type { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'

/**
 * The interim of G114: remove this file when an app stays signed in after a lost answer with no help of ours.
 *
 * A renewal changes the refresh token. When its answer is lost, the app has only the previous token, which the server
 * takes for 30 s more: from a phone one time, from a browser five times. One use more, or a later one, ends the session.
 * The client of Ferrobase asks again only after 30 s, and that is too late.
 */

type Send = typeof progressFetch

/** With no answer after this time, the same request goes out one more time. The first one goes on. */
const SECOND_AFTER_MS = 15_000

/** The server takes the previous token for this time after the renewal. */
const GRACE_MS = 30_000

/** The session goes on, or it is over. After another answer, such as the 502 of a proxy, the other request can still win. */
const isFinal = ({ ok, status }: Response) => ok || status === 401

interface Attempt {
    /** The answer with its whole body: a body that is cut is no answer. */
    answer: Promise<Response>
    cut: () => void
}

function attempt(send: Send, url: string, init: RequestInit): Attempt {
    const own = new AbortController()
    const cut = () => own.abort()
    const { signal } = init
    if (signal?.aborted) cut()
    signal?.addEventListener('abort', cut)

    async function run(): Promise<Response> {
        try {
            const answer = await send(url, { ...init, signal: own.signal })
            await answer.clone().text()
            return answer
        } finally {
            signal?.removeEventListener('abort', cut)
        }
    }
    return { answer: run(), cut }
}

/**
 * Sends the request, and one more when `maySendSecond` and no answer came. It ends at the first final answer, and then
 * stops the other request: one that reaches the server after the 30 s would end the session. With no final answer it ends
 * only when no request is open, so the caller cannot use the token while one is on its way.
 */
function sendUpToTwo(
    send: Send,
    url: string,
    init: RequestInit,
    maySendSecond: boolean
): Promise<Response> {
    return new Promise((resolve, reject) => {
        const open = new Set<Attempt>()
        const sentAt = Date.now()
        let otherAnswer: Response | null = null
        let timer: ReturnType<typeof setTimeout> | undefined

        function start(): void {
            const one = attempt(send, url, init)
            open.add(one)
            one.answer.then(
                answer => {
                    if (isFinal(answer)) {
                        finish(answer)
                        return
                    }
                    otherAnswer = answer
                    leave(one, null)
                },
                (error: unknown) => leave(one, error)
            )
        }

        function finish(answer: Response): void {
            clearTimeout(timer)
            resolve(answer)
            for (const { cut } of open) cut()
        }

        function leave(one: Attempt, error: unknown): void {
            open.delete(one)
            if (open.size > 0) return
            clearTimeout(timer)
            if (otherAnswer === null) reject(error)
            else resolve(otherAnswer)
        }

        start()
        if (!maySendSecond) return
        timer = setTimeout(() => {
            // The timers of a phone stop while the app is in the background
            if (Date.now() - sentAt < GRACE_MS) start()
        }, SECOND_AFTER_MS)
    })
}

/**
 * `send` with a second `/refresh` beside a slow one. Use one for all `Auth` of the app: it knows which renewals are open.
 *
 * On native the token is in the body, and the server takes the previous one only one time. So:
 * - a renewal with a token that is on its way sends nothing, and gets the answer of the open one;
 * - after a renewal with no final answer, the next ones send one request at a time, until a final answer comes. The
 *   client tries again by itself, and it must: perhaps no request reached the server.
 */
export function withSecondRefresh(send: Send): Send {
    const open = new Map<string, Promise<Response>>()
    /** The addresses whose last renewal had no final answer. */
    const unanswered = new Set<string>()

    async function refresh(url: string, init: RequestInit): Promise<Response> {
        const maySendSecond = !unanswered.has(url)
        unanswered.add(url)
        const answer = await sendUpToTwo(send, url, init, maySendSecond)
        if (isFinal(answer)) unanswered.delete(url)
        return answer
    }

    return async (input, init) => {
        const url = String(input)
        if (init?.method !== 'POST' || !url.endsWith('/api/auth/refresh')) return send(input, init)
        const key = `${url} ${init.body}`
        let running = open.get(key)
        if (running === undefined) {
            running = refresh(url, init).finally(() => open.delete(key))
            open.set(key, running)
        }
        // Each caller reads the body
        return (await running).clone()
    }
}
