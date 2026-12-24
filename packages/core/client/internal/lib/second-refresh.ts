import type { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { z } from 'zod'

/**
 * The interim of G114, for native only: remove this file when an app stays signed in after a lost answer with no help of
 * ours.
 *
 * A renewal changes the refresh token. When its answer is lost, the app has only the previous token, which the server
 * takes from a phone one time more, in the 30 s after the renewal. A later use, or a second one, ends the session. The
 * client of Ferrobase asks again only after 30 s, and that is too late.
 *
 * One fault stays: when the first answer comes after the second request went out, the second one is stopped. When it
 * reaches the server all the same, and after the 30 s, the server ends the good session.
 */

type Send = typeof progressFetch

/** With no answer after this time, the same request goes out one more time. The first one goes on. */
const SECOND_AFTER_MS = 15_000

/** A timer can be late. From here on the second request does not go out: it must reach the server in the 30 s. */
const TOO_LATE_MS = 20_000

const RENEWED = z.object({ accessToken: z.string() })
const ENDED = z.object({
    error: z.object({ code: z.enum(['invalid_refresh', 'user_disabled', 'session_ended']) }),
})

interface Answer {
    response: Response
    /**
     * The server renewed the session, or says that it is over. After another answer, such as the page or the 401 of a
     * proxy, nobody knows what the server did.
     */
    isFinal: boolean
}

/** It reads the whole body: a body that is cut is no answer. */
async function answerOf(response: Response): Promise<Answer> {
    const text = await response.clone().text()
    return { response, isFinal: (response.ok ? RENEWED : ENDED).safeParse(jsonOf(text)).success }
}

function jsonOf(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

interface Attempt {
    answer: Promise<Answer>
    cut: () => void
}

function attempt(send: Send, url: string, init: RequestInit): Attempt {
    const own = new AbortController()
    const cut = () => own.abort()
    const { signal } = init
    if (signal?.aborted) cut()
    signal?.addEventListener('abort', cut)

    async function run(): Promise<Answer> {
        try {
            return await answerOf(await send(url, { ...init, signal: own.signal }))
        } finally {
            signal?.removeEventListener('abort', cut)
        }
    }
    return { answer: run(), cut }
}

/**
 * Sends the request, and one more when `maySendSecond` and no answer came. It ends at the first final answer, and then
 * stops the other request. With no final answer it ends only when no request is open, so the caller cannot use the token
 * while one is on its way.
 */
function sendUpToTwo(
    send: Send,
    url: string,
    init: RequestInit,
    maySendSecond: boolean
): Promise<Answer> {
    return new Promise((resolve, reject) => {
        const open = new Set<Attempt>()
        const sentAt = Date.now()
        let otherAnswer: Answer | null = null
        let timer: ReturnType<typeof setTimeout> | undefined

        function start(): void {
            const one = attempt(send, url, init)
            open.add(one)
            one.answer.then(
                answer => {
                    // Before `finish`, which stops the open ones: the caller reads the body of this one later
                    open.delete(one)
                    if (answer.isFinal) {
                        finish(answer)
                        return
                    }
                    otherAnswer = answer
                    endWhenNoneIsOpen(null)
                },
                (error: unknown) => {
                    open.delete(one)
                    endWhenNoneIsOpen(error)
                }
            )
        }

        function finish(answer: Answer): void {
            clearTimeout(timer)
            resolve(answer)
            for (const { cut } of open) cut()
        }

        function endWhenNoneIsOpen(error: unknown): void {
            if (open.size > 0) return
            clearTimeout(timer)
            if (otherAnswer === null) reject(error)
            else resolve(otherAnswer)
        }

        // The time of day, and not a clock that never goes back: such a clock can stop while the phone sleeps, and the
        // second request would then go out at the end of the 30 s. A clock that was set back tells nothing.
        function startSecond(): void {
            const passed = Date.now() - sentAt
            if (passed >= 0 && passed < TOO_LATE_MS) start()
        }

        start()
        if (maySendSecond) timer = setTimeout(startSecond, SECOND_AFTER_MS)
    })
}

/**
 * `send` with a second `/refresh` beside a slow one. Use one for all `Auth` of the app: it knows which renewals are open.
 *
 * The token is in the body, and the server takes the previous one only one time. So:
 * - a renewal with a token that is on its way sends nothing, and gets the answer of the open one;
 * - after a renewal with no final answer, the next ones with the same token send one request at a time. The client tries
 *   again by itself, and it must: perhaps no request reached the server.
 */
export function withSecondRefresh(send: Send): Send {
    // The keys have the token. They are only in memory, and no log gets them.
    const open = new Map<string, Promise<Answer>>()
    /** For each address, the key of its last renewal that had no final answer. */
    const unanswered = new Map<string, string>()

    async function refresh(url: string, init: RequestInit, key: string): Promise<Answer> {
        const maySendSecond = unanswered.get(url) !== key
        unanswered.set(url, key)
        const answer = await sendUpToTwo(send, url, init, maySendSecond)
        if (answer.isFinal && unanswered.get(url) === key) unanswered.delete(url)
        return answer
    }

    return async (input, init) => {
        const url = String(input)
        if (init?.method !== 'POST' || !url.endsWith('/api/auth/refresh')) return send(input, init)
        const key = `${url} ${init.body}`
        let running = open.get(key)
        if (running === undefined) {
            running = refresh(url, init, key).finally(() => open.delete(key))
            open.set(key, running)
        }
        const { response } = await running
        // Each caller reads the body
        return response.clone()
    }
}
