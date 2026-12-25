import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { Href } from 'one'
import { useState } from 'react'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

// A move of the navigator above, from a page of this one
function leaveToLanding() {
    openPage(packageHref('shortcutstub') as Href, { action: 'replace' })
}

export default function ShortcutStubGuardEdit() {
    // One draft with no validation: only the guard reads it
    const [draft, setDraft] = useState('')
    const leave = useLeaveGuard(draft !== '')
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="stub-guard-editor">
            <PlainInput
                autoFocus
                className="rounded-lg border border-border p-3 text-foreground"
                value={draft}
                onChangeText={setDraft}
                accessibilityLabel="Draft"
                testID="stub-guard-input"
            />
            <Button onPress={leaveToLanding} testID="stub-guard-leave">
                <ButtonText>Leave</ButtonText>
            </Button>
            <ConfirmDialog
                isOpen={leave.isConfirming}
                onClose={leave.cancel}
                onConfirm={leave.discard}
                title="Discard changes?"
                message="Your draft will be lost."
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                isDestructive
                requiresServer={false}
                confirmTestID="stub-leave-discard"
            />
        </View>
    )
}
