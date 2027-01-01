import type { OperatorSetting } from '@ferrobase/client/operator'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    FixedValue,
    SettingNotes,
} from '@tinycld/core/client/internal/components/settings/server-settings/SettingRows'
import { useRemoveSecret } from '@tinycld/core/client/internal/components/settings/server-settings/use-remove-secret'
import type {
    FormValues,
    ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { inSentence } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { type Control, TextInput } from '@tinycld/core/client/ui/form'
import { View } from 'react-native'

interface SecretInputProps {
    isVisible: boolean
    label: string
    name: string
    control: Control<FormValues>
    testID: string
    onSubmit: () => void
}

function SecretInput({ isVisible, label, name, control, testID, onSubmit }: SecretInputProps) {
    if (!isVisible) return null
    return (
        <TextInput
            control={control}
            name={name}
            label={label}
            hint="Leave it empty to make no change."
            testID={testID}
            secureTextEntry
            // Not a password of this account: the browser must not fill one in, and iOS must not offer
            // a new one, which takes the typed letters
            autoComplete="new-password"
            textContentType="none"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onSubmit}
        />
    )
}

interface RemoveButtonProps {
    isVisible: boolean
    testID: string
    onPress: () => void
}

function RemoveButton({ isVisible, testID, onPress }: RemoveButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton
            testID={testID}
            onPress={onPress}
            variant="outline"
            className="mb-3 self-start"
        >
            <ButtonText>Remove</ButtonText>
        </ServerActionButton>
    )
}

interface SecretRowProps {
    field: ServerField
    entry: OperatorSetting
    control: Control<FormValues>
    testID: string
    isNoteAtTop: boolean
    onSubmit: () => void
    onSettled?: () => void
}

/** A secret of the server. The app never has its value: it says only whether one is there. */
export function SecretRow({
    field,
    entry,
    control,
    testID,
    isNoteAtTop,
    onSubmit,
    onSettled,
}: SecretRowProps) {
    const removal = useRemoveSecret(field, onSettled)
    return (
        <View>
            <FixedValue
                label={field.label}
                value={entry.set ? 'Set' : 'Not set'}
                testID={`${testID}-state`}
            />
            <SecretInput
                isVisible={entry.writable}
                label={`New ${inSentence(field.label)}`}
                name={field.name}
                control={control}
                testID={testID}
                onSubmit={onSubmit}
            />
            <RemoveButton
                // A value of the configuration of the server has no stored row to remove
                isVisible={entry.writable && entry.stored !== null}
                testID={`${testID}-remove`}
                onPress={removal.ask}
            />
            <SettingNotes entry={entry} isNoteAtTop={isNoteAtTop} isPendingAtEnd />
            <Refusal message={removal.refusal} />
            <ConfirmDialog
                isOpen={removal.isAsked}
                onClose={removal.cancel}
                onConfirm={removal.remove}
                title={`Remove the ${inSentence(field.label)}?`}
                message={
                    entry.appliesAt === 'now'
                        ? 'The server deletes the stored value, and the removal applies at once.'
                        : 'The server deletes the stored value at once. It uses the change after a restart.'
                }
                confirmLabel="Remove"
                confirmTestID={`${testID}-remove-confirm`}
                isSubmitting={removal.isPending}
                isDestructive
                requiresServer
            />
            {removal.proofDialog}
        </View>
    )
}
