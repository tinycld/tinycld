import { FerrobaseError } from '@ferrobase/client'
import { PublicShareError } from '@tinycld/core/client/components/public-share/types'
import { fetchWithNoUser } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { log } from '@tinycld/core/client/lib/logger'
import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'
import { refusalOf, ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'

/**
 * A request to a public route of a share, on `server`. It sends no sign-in, also for a signed-in user. Only the step of a
 * sign-in gives another `send`.
 */
export async function sendShareRequest(
    server: string,
    path: string,
    init?: RequestInit,
    send: typeof fetchWithNoUser = fetchWithNoUser
): Promise<Response> {
    // `https://server` and `@other.host/` make the address of another host, which would get the session
    if (!path.startsWith('/')) throw new Error('The path of a share request must start with "/"')
    try {
        return await send(`${server}${path}`, init)
    } catch (error) {
        throw init?.signal?.aborted ? error : new ServerUnreachableError(error)
    }
}

/** `response`, or the error of its status. */
export async function checkShareAnswer(response: Response): Promise<Response> {
    if (response.ok) return response
    const { status } = response
    if (status === 404 || status === 410) {
        throw new PublicShareError(status, `the server refused a share link: ${status}`)
    }
    throw await refusalOf(response, 'The server could not answer.')
}

const ends = new WeakMap<PublicShareError, () => void>()

/**
 * `answer`, and what to do when its refusal is the end of the link. Only the page knows that: a 404 can also be of one
 * file in a shared folder. The page calls `endSession` with the error.
 */
export async function whenLinkIsGone<T>(
    answer: Promise<T>,
    end: (refusal: PublicShareError) => void
): Promise<T> {
    try {
        return await answer
    } catch (error) {
        if (error instanceof PublicShareError) ends.set(error, () => end(error))
        throw error
    }
}

/** Takes the session away that a refused request used. */
export function endSession(refusal: PublicShareError): void {
    const end = ends.get(refusal)
    if (end) {
        end()
        return
    }
    // Without the text of the error: a package wrote it, and it can have the token of the link
    log.warn(
        'share.session-stays',
        'fetchMetadata threw a PublicShareError that is not from `request`, so the session stays in the memory',
        { status: refusal.status }
    )
}

/** What a query of a share keeps. The refusal is an answer too. */
export type ShareAnswer<T> =
    | { value: T; refusal: null }
    | { value: null; refusal: PublicShareError }

/**
 * For the `queryFn` of a share. React Query keeps the last data beside an error, so the content of a closed link would
 * stay in the memory. A refusal is data here, and takes the place of the content.
 */
export async function answerOrRefusal<T>(
    query: string,
    ask: () => Promise<T>
): Promise<ShareAnswer<T>> {
    try {
        return { value: await ask(), refusal: null }
    } catch (error) {
        if (error instanceof PublicShareError) {
            log.info('query.refused', error.message, { query })
            return { value: null, refusal: error }
        }
        // Many visitors of one office can reach the limit. That is no defect
        const isLimit = error instanceof FerrobaseError && error.code === 'too_many_requests'
        throw isLimit ? new QueryRefusal('the server refused a share request: 429') : error
    }
}
