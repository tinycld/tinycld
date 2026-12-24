export type ShareLinkReason = 'invalid_token' | 'link_not_found' | 'link_gone'

/**
 * A share link, or its session, that cannot be used. The reason is all that a visitor gets. The message has no token and
 * no cause, because an error can reach the log.
 */
export class ShareLinkError extends Error {
    readonly reason: ShareLinkReason
    /** The server signed the text, so it is no guess. Only for the limits: the visitor must not learn it. */
    readonly isAuthentic: boolean

    constructor(reason: ShareLinkReason, { isAuthentic = false } = {}) {
        super(`the share link cannot be used: ${reason}`)
        this.name = 'ShareLinkError'
        this.reason = reason
        this.isAuthentic = isAuthentic
    }
}
