import type { OperatorSetting } from '@ferrobase/client/operator'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { FieldRow } from '@tinycld/core/client/internal/components/settings/server-settings/FieldRow'
import { UnusedValues } from '@tinycld/core/client/internal/components/settings/server-settings/UnusedValues'
import {
    type ServerSettingsFormOptions,
    useServerSettingsForm,
} from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings-form'
import {
    FIXED_TEXT,
    PENDING_TEXT,
    settingStateOf,
} from '@tinycld/core/client/internal/lib/operator/setting-state'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface ServerSettingsFormProps extends ServerSettingsFormOptions {
    /** In place of the button "Save". */
    actions?: (form: ReturnType<typeof useServerSettingsForm>) => ReactNode
    /** In place of the general text about a restart. */
    pendingText?: string
}

/** The inputs of a table of settings of the server, and one button that saves them. */
export function ServerSettingsForm(props: ServerSettingsFormProps) {
    const { name, fields, entries, actions, pendingText = PENDING_TEXT } = props
    const form = useServerSettingsForm(props)
    const rows = fields.map(field => ({
        field,
        entry: entries.find(({ key }) => key === field.key),
    }))
    const present = rows.map(({ entry }) => entry).filter(entry => entry !== undefined)
    const isNoteAtTop = isAllFixed(present)
    return (
        <View>
            <Note isVisible={isNoteAtTop} text={FIXED_TEXT} />
            {rows.map(({ field, entry }) => (
                <FieldRow
                    key={field.key}
                    field={field}
                    entry={entry}
                    control={form.control}
                    secretControl={form.secretControl}
                    testID={`${name}-${field.name}`}
                    isNoteAtTop={isNoteAtTop}
                    onSubmit={form.save}
                    onSettled={props.onSettled}
                />
            ))}
            <Note isVisible={present.some(entry => entry.pending)} text={pendingText} />
            <Refusal message={form.refusal} />
            <Refusal message={form.report} />
            {form.notes.map(note => (
                <Refusal key={note} message={note} />
            ))}
            <UnusedValues
                name={name}
                fields={fields}
                entries={present}
                onSettled={props.onSettled}
            />
            {actions?.(form) ?? (
                <SaveButton
                    isVisible={present.some(entry => entry.writable)}
                    testID={`${name}-save`}
                    isDisabled={!form.canSave}
                    isSaving={form.isSaving}
                    onPress={form.save}
                />
            )}
            {form.proofDialog}
        </View>
    )
}

function isAllFixed(entries: readonly OperatorSetting[]) {
    return entries.every(entry => settingStateOf(entry) === 'fixed')
}

function Note({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return <Text className="mb-3 text-sm text-muted-foreground">{text}</Text>
}

interface SaveButtonProps {
    isVisible: boolean
    testID: string
    isDisabled: boolean
    isSaving: boolean
    onPress: () => void
}

function SaveButton({ isVisible, testID, isDisabled, isSaving, onPress }: SaveButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton
            testID={testID}
            isDisabled={isDisabled}
            onPress={onPress}
            className="self-start"
        >
            <ButtonText>{isSaving ? 'Saving…' : 'Save'}</ButtonText>
        </ServerActionButton>
    )
}
