import {
    ShareLinkError,
    type ShareLinkReason,
} from '@tinycld/core/server/internal/sharing/share-link-error'

const ANSWERS: Record<ShareLinkReason, { status: number; message: string }> = {
    invalid_token: { status: 401, message: 'This session is not valid. Open the link again.' },
    link_not_found: { status: 404, message: 'This link does not exist.' },
    link_gone: { status: 410, message: 'This link is no longer active.' },
}

/**
 * The answer of a public route for an error of the share functions. Null is another error: throw it again.
 *
 *     } catch (error) {
 *         const refusal = shareRefusal(error)
 *         if (refusal === null) throw error
 *         return refusal
 *     }
 */
export function shareRefusal(error: unknown): Response | null {
    if (!(error instanceof ShareLinkError)) return null
    const { status, message } = ANSWERS[error.reason]
    return Response.json({ error: { code: error.reason, message } }, { status })
}
