import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** An app with no page has no card in Settings → Apps, so an owner could not turn it off. */
export default function AutomationStubLanding() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="automationstub-landing">
            <EmptyState message="Automation stub landing" />
            <OpenSidebar />
        </View>
    )
}

/** On a phone, the sidebar is a drawer that the page opens. */
function OpenSidebar() {
    const setDrawerOpen = useWorkspaceStore(s => s.setDrawerOpen)
    if (useBreakpoint() !== 'mobile') return null
    return (
        <Button
            className="min-h-11"
            onPress={() => setDrawerOpen(true)}
            testID="automationstub-open-sidebar"
        >
            <ButtonText>Open the sidebar</ButtonText>
        </Button>
    )
}
