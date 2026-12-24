import { PageStack } from '@tinycld/core/client/components/PageStack'
import {
    SidebarItem,
    SidebarNav,
    SidebarSlot,
} from '@tinycld/core/client/components/sidebar-primitives'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const openLabels = () => openPage(appHref('settings/automationstub/account-taxonomy'))

/** The slot is here, and `termsstub` gives an entry to it: a package that is closed must add nothing. */
function AutomationStubSidebar() {
    return (
        <SidebarNav>
            <SidebarItem label="Gizmo labels" closesDrawer onPress={openLabels} />
            <SidebarSlot name="core.sidebarAfterNavigation" />
        </SidebarNav>
    )
}

export default function AutomationStubLayout() {
    return (
        <PackageSidebar sidebar={<AutomationStubSidebar />}>
            <PageStack />
        </PackageSidebar>
    )
}
