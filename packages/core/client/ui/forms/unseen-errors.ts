import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'
import { isRecord } from '@tinycld/core/client/lib/errors'
import type { Control, FieldErrors, FieldValues } from 'react-hook-form'

/** Not a field: the input of an error, which can be an element of the page. */
const INPUT_OF_ERROR = 'ref'

/** The errors that no input on the screen shows, each with the name of its field. */
export function unseenErrors<T extends FieldValues>(
    errors: FieldErrors<T>,
    control: Control<T>
): string[] {
    /** `inputs` has what react-hook-form knows of the inputs at the same place. */
    const messagesIn = (entry: unknown, inputs: unknown): string[] => {
        if (!isRecord(entry)) return []
        const place = isRecord(inputs) ? inputs : {}
        if (typeof entry.message !== 'string')
            return Object.entries(entry).flatMap(([key, child]) =>
                key === INPUT_OF_ERROR ? [] : messagesIn(child, place[key])
            )
        const isOnScreen = isRecord(place._f) && place._f.mount === true
        return isOnScreen ? [] : [entry.message]
    }
    const inputs: Record<string, unknown> = control._fields
    return Object.entries(errors).flatMap(([field, entry]) =>
        messagesIn(entry, inputs[field]).map(message =>
            // A rule of the whole schema has no field
            field ? `${fieldLabel(field)}: ${message}` : message
        )
    )
}
