import { PageStack } from '@tinycld/core/client/components/PageStack'
import { SidebarItem, SidebarNav } from '@tinycld/core/client/components/sidebar-primitives'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const openAll = () => openPage(packageHref('searchalphastub') as Href, { action: 'navigate' })

const Sidebar = () => (
    <SidebarNav>
        <SidebarItem label="All records" testID="searchalphastub-all" onPress={openAll} />
    </SidebarNav>
)

/** A sidebar that stays while a row of the search opens another page beside it. */
export default function SearchAlphaLayout() {
    return (
        <PackageSidebar sidebar={<Sidebar />}>
            <PageStack />
        </PackageSidebar>
    )
}
