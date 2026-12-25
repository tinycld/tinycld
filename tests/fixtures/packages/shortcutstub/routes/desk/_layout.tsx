import { PageStack } from '@tinycld/core/client/components/PageStack'
import { SidebarItem, SidebarNav } from '@tinycld/core/client/components/sidebar-primitives'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import type { Href } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function Tray({ id }: { id: string }) {
    const { pathname } = useUrl()
    const href = `${packageHref('shortcutstub')}/desk/${id}`
    return (
        <SidebarItem
            label={id}
            testID={`stub-tray-${id}`}
            isActive={pathname === href}
            closesDrawer
            onPress={() => openPage(href as Href, { action: 'navigate' })}
        />
    )
}

function DeskSidebar() {
    return (
        <SidebarNav>
            <Tray id="in" />
            <Tray id="out" />
        </SidebarNav>
    )
}

/** A sidebar, which stays while the page beside it changes. */
export default function ShortcutStubDesk() {
    return (
        <PackageSidebar sidebar={<DeskSidebar />}>
            <PageStack />
        </PackageSidebar>
    )
}
