import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import type { Href } from 'one'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function openGuard() {
    openPage(`${packageHref('shortcutstub')}/guard` as Href)
}

function openShelf() {
    openPage(`${packageHref('shortcutstub')}/shelf/one` as Href)
}

export default function ShortcutStubLanding() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="shortcutstub-landing">
            <EmptyState message="Shortcut stub landing" />
            <Button onPress={openGuard} testID="stub-open-guard">
                <ButtonText>Open guarded stack</ButtonText>
            </Button>
            <Button onPress={openShelf} testID="stub-open-shelf">
                <ButtonText>Open shelf</ButtonText>
            </Button>
        </View>
    )
}
