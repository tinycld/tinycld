import { useFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { type Control, useWatch } from '@tinycld/core/client/ui/form'
import type { FieldNotes } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import type { SelectOption } from '@tinycld/core/shared/lib/forms/definition'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { Text } from 'react-native'
import { fieldNoteText } from './live-note-text'

interface LiveNoteTextProps {
    message?: string
    /** For `aria-describedby` of the input, when that has an error too. */
    id?: string
    testID: string
}

/** What another person did to a value that the user changed too. It is no error: a save is possible. */
export function LiveNoteText({ message, id, testID }: LiveNoteTextProps) {
    if (!message) return null
    return (
        <Text
            nativeID={id}
            className="text-xs text-warning-soft-foreground mt-1"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID={testID}
        >
            {message}
        </Text>
    )
}

interface FieldNoteProps {
    control: Control<FormValues>
    fieldKey: string
    /** The kind of the control that core draws; `custom` for a component of the host. */
    kind: string
    options?: readonly SelectOption[]
    id: string
}

function WatchedNote({
    control,
    fieldKey,
    kind,
    options,
    id,
    notes,
}: FieldNoteProps & { notes: FieldNotes }) {
    const mine = useWatch({ control, name: fieldKey })
    const message = fieldNoteText(kind, notes, mine, options)
    return <LiveNoteText message={message} id={id} testID={`form-field-${fieldKey}-note`} />
}

/** The note under a field. It watches the value only while there is one, so that typing draws nothing more. */
export function FieldNote(props: FieldNoteProps) {
    const notes = useFieldNotes(props.control, props.fieldKey)
    if (!notes) return null
    return <WatchedNote {...props} notes={notes} />
}
