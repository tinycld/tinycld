// A helper of the tests of the reports client: the routes of the reports, answered by the test.
import { type ServerFetch, untilAborted } from '@tinycld/core/client/lib/server-fetch'

/** The context of a Ferrobase client with no commit to report: a watch that never signals. */
export const quietContext = { connection: { watch: () => () => {} } }

export interface SentRequest {
    path: string
    method: string
    /** The body of the request, parsed; undefined with no body. */
    body: unknown
    signal: AbortSignal | null | undefined
    repeatable: boolean
}

/** A `Response` goes out as it is, and each other value as a JSON answer with the status 200. */
export function fakeReportsServer(answer: (request: SentRequest) => unknown) {
    const requests: SentRequest[] = []
    const fetch: ServerFetch = async (path, init = {}) => {
        const { method = 'GET', body, signal, repeatable = false } = init
        const request = {
            path,
            method,
            body: typeof body === 'string' ? JSON.parse(body) : undefined,
            signal,
            repeatable,
        }
        requests.push(request)
        // A request that the caller cancels rejects, as a real one does
        const pending = Promise.resolve(answer(request))
        const value = await (signal ? untilAborted(pending, signal) : pending)
        return value instanceof Response ? value : Response.json(value)
    }
    return { fetch, requests }
}

/** A route that refuses, as the routes of the reports answer it. */
export const refusedAnswer = (status: number, body: Record<string, unknown> = {}) =>
    Response.json(body, { status })
