import { StackActions } from '@react-navigation/native'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Href, useNavigationContainerRef } from 'one'

/**
 * The move of a package switcher. The pages of all packages are in one stack, and a switch is no step in a history:
 * with the pages of the other package below, the swipe from the left edge would go back to it, and not open the sidebar.
 */
export function useOpenPackage() {
    const container = useNavigationContainerRef()
    return (href: Href) => {
        // Not `router.dismissAll`: it empties the innermost stack only, such as that of the settings
        const root = container.getRootState()
        const pages = root?.routes.find(route => route.name === 'a/(app)')?.state
        if (pages?.key && (pages.index ?? 0) > 0) {
            container.dispatch({ ...StackActions.popToTop(), target: pages.key })
        }
        openPage(href, { action: 'replace' })
    }
}
