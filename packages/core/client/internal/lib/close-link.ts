import { forgetLinkToken } from '@tinycld/core/client/internal/lib/link-token'
import { openPage } from '@tinycld/core/client/lib/open-page'

/** Leaves the page of a link without its use. */
export function closeLink(): void {
    forgetLinkToken()
    openPage('/', { action: 'replace' })
}
