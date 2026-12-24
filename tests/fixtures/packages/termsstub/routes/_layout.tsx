import { PageStack } from '@tinycld/core/client/components/PageStack'
import { SidebarItem, SidebarNav } from '@tinycld/core/client/components/sidebar-primitives'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function TermsStubSidebar() {
    return (
        <View className="flex-1" testID="termsstub-sidebar">
            <SidebarNav>
                <SidebarItem label="Terms stub sidebar" />
            </SidebarNav>
        </View>
    )
}

export default function TermsStubLayout() {
    return (
        <PackageSidebar sidebar={<TermsStubSidebar />}>
            <PageStack />
        </PackageSidebar>
    )
}
