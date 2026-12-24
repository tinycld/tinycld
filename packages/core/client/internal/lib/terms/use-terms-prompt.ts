import { useIsWaitOver } from '@tinycld/core/client/internal/lib/start-wait'
import { usePackageTermsPromptStore } from '@tinycld/core/client/internal/lib/stores/package-terms-prompt-store'
import { declaredTerms } from '@tinycld/core/client/internal/lib/terms/declared-terms'
import { usePackageTermsList } from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

const NOTHING = { isReady: true, href: null }

/**
 * Where the start page sends an owner who did not decide on the terms of an app: to the list of the terms, one time for
 * each load of the app. `href` is null when there is nothing to ask, and until `isReady` nobody knows it. A declined
 * app does not ask again.
 *
 * Only the start page uses it, so a link to a page is not interrupted. The page of the app itself shows its terms.
 */
export function useTermsPrompt() {
    const hasPrompted = usePackageTermsPromptStore(s => s.hasPrompted)
    const { isOwner, isReady: isRoleReady, isError: isRoleLost } = useCurrentRole()
    const { entries, areDecisionsKnown, isReady, isError } = usePackageTermsList()
    const isWaitOver = useIsWaitOver({ isReady, isError })
    const isForOther = isRoleReady && !isRoleLost && !isOwner
    if (declaredTerms().length === 0 || hasPrompted || isForOther) return NOTHING
    const isUndecided =
        isOwner &&
        areDecisionsKnown &&
        entries.some(entry => entry.state === 'pending' && !entry.isDeclined)
    return isUndecided
        ? { isReady: true, href: appHref('settings/package-terms') }
        : { isReady: isWaitOver, href: null }
}
