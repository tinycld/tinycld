import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

/**
 * Tells if the owner saw the terms of an app since the app loaded. The start page asks only before that, so "Not now" and
 * a press of Home do not send the owner back again. It is not saved: the next load of the app asks again.
 */
interface PackageTermsPromptState {
    hasPrompted: boolean
    markPrompted: () => void
}

export const usePackageTermsPromptStore = create<PackageTermsPromptState>()(set => ({
    hasPrompted: false,
    markPrompted: () => set(s => (s.hasPrompted ? s : { hasPrompted: true })),
}))
resetOnUserChange(usePackageTermsPromptStore)
