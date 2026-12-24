import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'
import { useFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import type { FieldNotes } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { useState } from 'react'
import { type Control, type FieldValues, type Path, useWatch } from 'react-hook-form'
import { Pressable, Text } from 'react-native'
import { ALERT_LIVE_REGION, useIosAnnouncement } from './announced-text'
import type { SelectOption } from './ButtonGroup'
import { fieldNoteText, shortNote } from './live-note-text'

interface LiveNoteTextProps {
    message?: string
    /** The name of the field, for the button: two fields can have a long note at the same time. */
    label: string
    /** For `aria-describedby` of the input. */
    id?: string
    testID: string
    /** Empty where the parent has a gap. */
    className?: string
}

/** What another person did to a value that the user changed too. It is no error: a save is possible. */
export function LiveNoteText(props: LiveNoteTextProps) {
    const { message, label, id, testID, className = 'mt-1' } = props
    // The text that the user asked for in full: another one starts short again
    const [opened, setOpened] = useState<string>()
    const isAll = message !== undefined && opened === message
    const short = message && shortNote(message)
    const shown = isAll ? message : short
    useIosAnnouncement(shown)
    if (!shown) return null
    return (
        <>
            <Text
                nativeID={id}
                className={`text-xs text-warning-soft-foreground ${className}`}
                accessibilityRole="alert"
                accessibilityLiveRegion={ALERT_LIVE_REGION}
                testID={testID}
            >
                {shown}
            </Text>
            <ShowAllButton
                isVisible={short !== message}
                label={label}
                isAll={isAll}
                onPress={() => setOpened(isAll ? undefined : message)}
                testID={`${testID}-all`}
            />
        </>
    )
}

interface ShowAllButtonProps {
    isVisible: boolean
    label: string
    isAll: boolean
    onPress: () => void
    testID: string
}

/**
 * Not in the alert: a screen reader would read its name with each note. The name tells the state, so there is no
 * `aria-expanded`: a screen reader would tell it two times.
 */
function ShowAllButton({ isVisible, label, isAll, onPress, testID }: ShowAllButtonProps) {
    const target = useFingerTarget()
    if (!isVisible) return null
    const text = isAll ? 'Show less' : 'Show all'
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${text} of ${label}`}
            onPress={onPress}
            className={`self-start ${target}`}
            testID={testID}
        >
            <Text className="text-xs text-link">{text}</Text>
        </Pressable>
    )
}

export interface FieldNoteProps<T extends FieldValues> {
    control: Control<T>
    name: Path<T>
    /** Give it to the control too, such as with `groupA11y`, so that a screen reader says the note with the control. */
    id: string
    /** The name of the field for a screen reader. Defaults to one made of `name`. */
    label?: string
    /** How the note shows the other value. `custom`, the default, tells only that there is one. */
    kind?: string
    /** With the kind `select`: the names of the values. */
    options?: readonly SelectOption[]
    /** Defaults to `<name>-note`. */
    testID?: string
}

function WatchedNote<T extends FieldValues>(props: FieldNoteProps<T> & { notes: FieldNotes }) {
    const { control, name, id, kind = 'custom', options, notes, testID = `${name}-note` } = props
    const mine = useWatch({ control, name })
    const message = fieldNoteText(kind, notes, mine, options)
    const label = props.label ?? fieldLabel(name)
    return <LiveNoteText message={message} label={label} id={id} testID={testID} />
}

/**
 * The note under a control that is not an input of this directory, such as a color. Those inputs show their own note. It
 * watches the value only while there is a note, so that typing draws nothing more.
 */
export function FieldNote<T extends FieldValues>(props: FieldNoteProps<T>) {
    const notes = useFieldNotes(props.control, props.name)
    if (!notes) return null
    return <WatchedNote {...props} notes={notes} />
}
