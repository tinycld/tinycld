// The way through each public route of a share link: the limits, the check of the link, and the answer of a refusal.

import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import { allowRequest, type RateRule, tooManyRequests } from '@tinycld/core/server/rate-limit'
import type { CheckedShareLink } from '@tinycld/core/server/sharing/link'
import { shareRefusal } from '@tinycld/core/server/sharing/refusal'

/** The limits of one kind of route. `SHARE_LIMITS` has them. */
export interface ShareLimits {
    /** For each network, over all links of the package, also for a token that opens nothing. */
    network: RateRule
    /** For each network on one link. With no known network, for the link: all its visitors then share the count. */
    visitor: RateRule
}

interface ShareServer {
    /** With full authority: `ctx.admin.db`. */
    db: Parameters<typeof allowRequest>[0]['db']
    /** The package's own `kv` of `ferrobase:server`. */
    kv: Parameters<typeof allowRequest>[0]['kv']
    /** `ctx.client`. Null when the server does not know the address: all visitors of a link then share one count. */
    client: { readonly network: string } | null
}

/**
 * Checks the limits and the link of a request, then runs the route. `check` calls `resolveShareLink` or
 * `checkShareSession`, whose refusal becomes the answer here. Read the body of the request in `check` or in `run`, so that
 * a refused flood costs no parse.
 *
 * The limit of the network comes before `check`, so a flood of wrong tokens stops too. The other one comes after it: its
 * key has the id of the checked link, so a wrong token gets no count of its own, and a new session gets no new one.
 *
 * A link has no limit over all networks, because a few networks could then close it for each other visitor. So this does
 * not stop many networks that load the server together.
 *
 * The network of a visitor is only in the keys of `kv.limit`. The server deletes an ended window at most one time an hour,
 * and only before a write. So the network stays about an hour, and longer on a server with no writes. Write it to no log
 * and no row.
 */
export async function answerShareRequest<T extends { link: CheckedShareLink }>(
    server: ShareServer,
    limits: ShareLimits,
    check: () => Promise<T>,
    run: (checked: T) => Promise<Response>
): Promise<Response> {
    const { client } = server
    return orRefusal(async () => {
        if (client !== null && !(await allowRequest(server, limits.network, client.network))) {
            return tooManyRequests(limits.network.windowMs)
        }
        return runAllowed(server, limits.visitor, await check(), run)
    })
}

/**
 * The same way for the address of a file: `check` calls `checkShareFile`. A page can show hundreds of files, so a good
 * ticket does not count for the network. A wrong one does, after its check: it takes from the limit of the guesses. An
 * ended ticket, and one of a link or a file that went away, is no guess, because the server signed it. It has the limit of
 * the good ones, so that a page that wakes with hundreds of them can still ask for new ones.
 */
export async function answerTicketRequest<T extends { link: CheckedShareLink }>(
    server: ShareServer,
    limits: ShareLimits,
    check: () => Promise<T>,
    run: (checked: T) => Promise<Response>
): Promise<Response> {
    let checked: T
    try {
        checked = await check()
    } catch (error) {
        return refuseTicket(server, isGuess(error) ? limits.network : limits.visitor, error)
    }
    return orRefusal(() => runAllowed(server, limits.visitor, checked, run))
}

const isGuess = (error: unknown): boolean =>
    error instanceof ShareLinkError && error.reason === 'invalid_token' && !error.isAuthentic

async function refuseTicket(
    server: ShareServer,
    rule: RateRule,
    error: unknown
): Promise<Response> {
    const refusal = refusalOf(error)
    const { client } = server
    const isAllowed = client === null || (await allowRequest(server, rule, client.network))
    return isAllowed ? refusal : tooManyRequests(rule.windowMs)
}

async function runAllowed<T extends { link: CheckedShareLink }>(
    server: ShareServer,
    rule: RateRule,
    checked: T,
    run: (checked: T) => Promise<Response>
): Promise<Response> {
    const { id } = checked.link
    const key = server.client === null ? id : `${id} ${server.client.network}`
    return (await allowRequest(server, rule, key)) ? run(checked) : tooManyRequests(rule.windowMs)
}

const orRefusal = (answer: () => Promise<Response>): Promise<Response> => answer().catch(refusalOf)

function refusalOf(error: unknown): Response {
    const refusal = shareRefusal(error)
    if (refusal === null) throw error
    return refusal
}
