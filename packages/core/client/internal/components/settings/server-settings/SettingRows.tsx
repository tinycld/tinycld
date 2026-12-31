// The parts of a row whose setting can be one that the app cannot change.
import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    lockTextOf,
    PENDING_TEXT,
    settingStateOf,
    UNUSED_TEXT,
} from '@tinycld/core/client/internal/lib/operator/setting-state'
import { Text, View } from 'react-native'

interface SettingNotesProps {
    entry: OperatorSetting
    /** The page says one time, at its top, that nothing can be changed. */
    isNoteAtTop: boolean
    /** A form of many inputs says one time that a restart is necessary. */
    isPendingAtEnd?: boolean
}

/** Below a setting: why it cannot be changed, and that a restart is necessary. */
export function SettingNotes({ entry, isNoteAtTop, isPendingAtEnd = false }: SettingNotesProps) {
    const lock = isNoteAtTop ? null : lockTextOf(settingStateOf(entry))
    const pending = entry.pending && !isPendingAtEnd ? PENDING_TEXT : null
    const unused = entry.stored?.ignored ? UNUSED_TEXT : null
    const notes = [lock, unused, pending].filter(note => note !== null)
    return notes.map(note => (
        <Text key={note} className="mb-3 text-sm text-muted-foreground">
            {note}
        </Text>
    ))
}

/** In the place of an input, for a value that the app cannot change. */
export function FixedValue({
    label,
    value,
    testID,
}: {
    label: string
    value: string
    testID: string
}) {
    return (
        <View className="mb-3 flex-row justify-between gap-4">
            <Text className="shrink text-sm font-semibold text-foreground">{label}</Text>
            <Text testID={testID} className="shrink text-sm text-foreground">
                {value}
            </Text>
        </View>
    )
}
