// The way through each public route of a share link: the limits, the check of the link, and the answer of a refusal.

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
 * key has the token of the checked link, so a wrong token gets no count of its own, and a new session gets no new one.
 *
 * A link has no limit over all networks, because a few networks could then close it for each other visitor. So this does
 * not stop many networks that load the server together.
 *
 * The network of a visitor is only in the keys of `kv.limit`. The server deletes an ended window at most one time an hour,
 * and only before a write. So the network stays about an hour, and longer on a server with no writes. Write it to no log
 * and no row.
 */
export async function answerShareRequest<T extends { link: CheckedShareLink }>(
    { db, kv, client }: ShareServer,
    { network, visitor }: ShareLimits,
    check: () => Promise<T>,
    run: (checked: T) => Promise<Response>
): Promise<Response> {
    const isAllowed = (rule: RateRule, key: string) => allowRequest({ db, kv }, rule, key)
    try {
        if (client !== null && !(await isAllowed(network, client.network))) {
            return tooManyRequests(network.windowMs)
        }
        const checked = await check()
        const { token } = checked.link
        if (!(await isAllowed(visitor, client === null ? token : `${token} ${client.network}`))) {
            return tooManyRequests(visitor.windowMs)
        }
        return await run(checked)
    } catch (error) {
        const refusal = shareRefusal(error)
        if (refusal === null) throw error
        return refusal
    }
}
