// The stored values that the last start of the server left out. The server keeps them, and each
// later start leaves them out again until a save or this removal.
import type { OperatorSetting } from '@ferrobase/client/operator'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useRemoveUnused } from '@tinycld/core/client/internal/components/settings/server-settings/use-remove-unused'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Text, View } from 'react-native'

interface UnusedValuesProps {
    name: string
    fields: readonly ServerField[]
    entries: readonly OperatorSetting[]
    onSettled?: () => void
}

export function UnusedValues({ name, fields, entries, onSettled }: UnusedValuesProps) {
    const removal = useRemoveUnused(name, fields, onSettled)
    const isVisible = entries.some(entry => entry.writable && entry.stored?.ignored)
    if (!isVisible) return null
    return (
        <View className="mb-3">
            <Text className="mb-3 text-sm text-foreground">
                At its last start, the server did not use some stored values, and it works with
                others. Save correct values, or remove the stored ones.
            </Text>
            <ServerActionButton
                testID={`${name}-remove-unused`}
                onPress={removal.ask}
                variant="outline"
                className="self-start"
            >
                <ButtonText>Remove the values that are not in use</ButtonText>
            </ServerActionButton>
            <Refusal message={removal.refusal} />
            <ConfirmDialog
                isOpen={removal.isAsked}
                onClose={removal.cancel}
                onConfirm={removal.remove}
                title="Remove the values that are not in use?"
                message="The server deletes these stored values."
                confirmLabel="Remove"
                confirmTestID={`${name}-remove-unused-confirm`}
                isSubmitting={removal.isPending}
                isDestructive
                requiresServer
            />
            {removal.proofDialog}
        </View>
    )
}
