import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Href, router } from 'one'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function openGuard() {
    router.push(`${packageHref('shortcutstub')}/guard` as Href)
}

export default function ShortcutStubLanding() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="shortcutstub-landing">
            <EmptyState message="Shortcut stub landing" />
            <Button onPress={openGuard} testID="stub-open-guard">
                <ButtonText>Open guarded stack</ButtonText>
            </Button>
        </View>
    )
}
