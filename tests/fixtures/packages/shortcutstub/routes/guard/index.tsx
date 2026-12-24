import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Href, router } from 'one'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function openEditor() {
    router.push(`${packageHref('shortcutstub')}/guard/edit` as Href)
}

export default function ShortcutStubGuardIndex() {
    return (
        <View className="flex-1 bg-background p-4">
            <Button onPress={openEditor} testID="stub-guard-open-editor">
                <ButtonText>Open editor</ButtonText>
            </Button>
        </View>
    )
}
