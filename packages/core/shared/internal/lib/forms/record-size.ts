// How large the custom fields of one record can be. The hooks of a form host and the form of a record use these.
import type { FormDefinition } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

/**
 * The most bytes of the JSON column of the custom fields of a record, as JSON text.
 *
 * An interim limit: the owner wants no limits of the form engine. Ferrobase makes a copy of the record in each `before`
 * hook (G120), so the hook cannot finish its checks of a much larger record in its time. Raise or remove it with G120.
 *
 * A table of many small rows sets it: each write of this size passes with a third of the time of a hook, because a
 * slower machine must pass too.
 */
export const RECORD_FIELDS_MAX_BYTES = 48 * 1024

const LABEL_SHOWN = 60
const sizeOf = (value: unknown) => utf8Size(JSON.stringify(value) ?? '')
const inKilobytes = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`

export interface RecordSizeProblem {
    /** The key of the field that takes the most. */
    key: string
    message: string
}

/** What to tell the user, or null when the custom values are within the limit. */
export function recordSizeProblem(
    definition: FormDefinition,
    fields: Record<string, unknown>
): RecordSizeProblem | null {
    const size = sizeOf(fields)
    if (size <= RECORD_FIELDS_MAX_BYTES) return null
    let largest = { key: '', bytes: 0 }
    for (const [key, value] of Object.entries(fields)) {
        const bytes = sizeOf(value)
        if (bytes > largest.bytes) largest = { key, bytes }
    }
    const found = definition.fields.find(f => f.key === largest.key)
    const label = [...(found && found.kind !== 'builtin' ? found.label : largest.key)]
    const shown =
        label.length > LABEL_SHOWN ? `${label.slice(0, LABEL_SHOWN).join('')}…` : label.join('')
    return {
        key: largest.key,
        message: `The custom fields are too large: ${inKilobytes(size)} of at most ${inKilobytes(RECORD_FIELDS_MAX_BYTES)}. "${shown}" takes the most. Make it shorter.`,
    }
}
