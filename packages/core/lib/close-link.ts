import { forgetLinkToken } from '@tinycld/core/lib/link-token'
import { router } from 'one'

/** Leaves the page of a link without its use. */
export function closeLink(): void {
    forgetLinkToken()
    router.replace('/')
}
