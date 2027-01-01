import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    FixedValue,
    SettingNotes,
} from '@tinycld/core/client/internal/components/settings/server-settings/SettingRows'
import type {
    UpdateSettings,
    UpdateValues,
} from '@tinycld/core/client/internal/lib/operator/update-window'
import { type Control, TextInput } from '@tinycld/core/client/ui/form'
import { View } from 'react-native'

interface FieldsProps {
    control: Control<UpdateValues>
    isNoteAtTop: boolean
    onSubmit: () => void
}

/** When in the day an update can start, and in which time zone that is. */
export function UpdateWindowFields({
    settings,
    ...props
}: FieldsProps & { settings: UpdateSettings }) {
    return (
        <View>
            <WindowFields entry={settings.window} {...props} />
            <ZoneField entry={settings.timeZone} {...props} />
        </View>
    )
}

function WindowFields({ entry, ...props }: FieldsProps & { entry: OperatorSetting | undefined }) {
    if (entry === undefined) return null
    return (
        <View>
            <WindowValue entry={entry} {...props} />
            <SettingNotes entry={entry} isNoteAtTop={props.isNoteAtTop} />
        </View>
    )
}

function WindowValue({ entry, control, onSubmit }: FieldsProps & { entry: OperatorSetting }) {
    if (!entry.writable) {
        return (
            <FixedValue
                label="Updates can start"
                value={String(entry.value).replace('-', ' to ')}
                testID="updates-window-value"
            />
        )
    }
    return (
        <View className="flex-row gap-3">
            <TextInput
                control={control}
                name="start"
                label="Start from"
                testID="updates-start"
                wrapperProps={{ className: 'mb-3 flex-1 gap-1.5' }}
                autoCorrect={false}
                onSubmitEditing={onSubmit}
            />
            <TextInput
                control={control}
                name="end"
                label="Start until"
                testID="updates-end"
                wrapperProps={{ className: 'mb-3 flex-1 gap-1.5' }}
                autoCorrect={false}
                onSubmitEditing={onSubmit}
            />
        </View>
    )
}

function ZoneField({ entry, ...props }: FieldsProps & { entry: OperatorSetting | undefined }) {
    if (entry === undefined) return null
    return (
        <View>
            <ZoneValue entry={entry} {...props} />
            <SettingNotes entry={entry} isNoteAtTop={props.isNoteAtTop} />
        </View>
    )
}

function ZoneValue({ entry, control, onSubmit }: FieldsProps & { entry: OperatorSetting }) {
    if (!entry.writable) {
        return (
            <FixedValue
                label="Time zone"
                value={String(entry.value)}
                testID="updates-time-zone-value"
            />
        )
    }
    return (
        <TextInput
            control={control}
            name="timeZone"
            label="Time zone"
            hint="A name such as Europe/Berlin."
            testID="updates-time-zone"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onSubmit}
        />
    )
}
