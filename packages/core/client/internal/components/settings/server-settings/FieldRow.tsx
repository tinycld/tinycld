import type { OperatorSetting } from '@ferrobase/client/operator'
import { ScheduleInputs } from '@tinycld/core/client/internal/components/settings/server-settings/ScheduleInputs'
import { SecretRow } from '@tinycld/core/client/internal/components/settings/server-settings/SecretRow'
import {
    FixedValue,
    SettingNotes,
} from '@tinycld/core/client/internal/components/settings/server-settings/SettingRows'
import {
    type FormValues,
    formValuesOf,
    type ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { type Control, SelectInput, TextInput, Toggle } from '@tinycld/core/client/ui/form'
import { View } from 'react-native'

interface FieldRowProps {
    field: ServerField
    /** Absent for a key that this user cannot read. */
    entry: OperatorSetting | undefined
    control: Control<FormValues>
    secretControl: Control<FormValues>
    testID: string
    isNoteAtTop: boolean
    onSubmit: () => void
    onSettled?: () => void
}

export function FieldRow(props: FieldRowProps) {
    const { field, entry, control, secretControl, onSettled, ...row } = props
    if (entry === undefined) return null
    if (field.kind === 'secret') {
        return (
            <SecretRow
                field={field}
                entry={entry}
                control={secretControl}
                onSettled={onSettled}
                {...row}
            />
        )
    }
    return (
        <View>
            <FieldValue field={field} entry={entry} control={control} {...row} />
            <SettingNotes entry={entry} isNoteAtTop={row.isNoteAtTop} isPendingAtEnd />
        </View>
    )
}

/** A value that the app cannot change. A key with a hidden value can be set all the same. */
function fixedText(field: ServerField, entry: OperatorSetting): string {
    // A choice and a switch have a default in use when nothing sets them
    const hasDefault = field.kind === 'choice' || field.kind === 'switch'
    if (entry.value === null) return entry.set ? 'Set' : 'Not set'
    if (!entry.set && !hasDefault) return 'Not set'
    const value = formValuesOf([field], [entry])[field.name]
    // The cron text says more than how often
    if (field.kind === 'schedule') return String(entry.value)
    if (field.kind === 'switch') return value === true ? 'On' : 'Off'
    if (field.kind === 'choice') {
        return field.options.find(option => option.value === value)?.label ?? String(value)
    }
    return value === '' ? 'Not set' : String(value)
}

interface FieldValueProps {
    field: ServerField
    entry: OperatorSetting
    control: Control<FormValues>
    testID: string
    onSubmit: () => void
}

function FieldValue({ field, entry, control, testID, onSubmit }: FieldValueProps) {
    const { name, label, hint } = field
    if (!entry.writable) {
        return (
            <FixedValue label={label} value={fixedText(field, entry)} testID={`${testID}-value`} />
        )
    }
    if (field.kind === 'schedule') {
        return <ScheduleInputs field={field} {...{ entry, control, testID, onSubmit }} />
    }
    if (field.kind === 'switch') {
        return <Toggle control={control} name={name} label={label} hint={hint} testID={testID} />
    }
    if (field.kind === 'choice') {
        return (
            <SelectInput
                control={control}
                name={name}
                label={label}
                hint={hint}
                options={[...field.options]}
                testID={testID}
            />
        )
    }
    return (
        <TextInput
            control={control}
            name={name}
            label={label}
            hint={hint}
            testID={testID}
            keyboardType={field.kind === 'number' ? 'number-pad' : 'default'}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onSubmit}
        />
    )
}
