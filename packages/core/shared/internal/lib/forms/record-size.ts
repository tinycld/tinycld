// How large the custom fields of one record can be. The hooks of a form host and the form of a record use these.
import type { FormDefinition } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

/**
 * The most values of the JSON column of the custom fields of a record: each object, list, text, number, true, false and
 * null counts one. The time of the checks of a hook grows with this number more than with the bytes.
 *
 * An interim limit: the owner wants no limits of the form engine. Raise or remove it with G120 and G123 of Ferrobase.
 *
 * A write of this size passes with a third of the time of a hook, because a slower machine must pass too.
 */
export const RECORD_FIELDS_MAX_VALUES = 7_000

/**
 * The most bytes of that column, as JSON text. Ferrobase makes a copy of the record in each `before` hook (G120).
 *
 * An interim limit, as the one above: raise or remove it with G120 and G123.
 */
export const RECORD_FIELDS_MAX_BYTES = 128 * 1024

const LABEL_SHOWN = 60
const inKilobytes = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`

function countValues(value: unknown): number {
    if (typeof value !== 'object' || value === null) return 1
    let count = 1
    for (const key in value) count += countValues((value as Record<string, unknown>)[key])
    return count
}

const sizeOf = (value: unknown) => utf8Size(JSON.stringify(value) ?? '')

export interface RecordSizeProblem {
    /** The key of the field that takes the most. */
    key: string
    message: string
}

/** The key with the largest `measure`, and its label as a person reads it. */
function largestField(
    definition: FormDefinition,
    fields: Record<string, unknown>,
    measure: (value: unknown) => number
) {
    let largest = { key: '', size: 0 }
    for (const [key, value] of Object.entries(fields)) {
        const size = measure(value)
        if (size > largest.size) largest = { key, size }
    }
    const found = definition.fields.find(f => f.key === largest.key)
    const label = [...(found && found.kind !== 'builtin' ? found.label : largest.key)]
    const shown =
        label.length > LABEL_SHOWN ? `${label.slice(0, LABEL_SHOWN).join('')}…` : label.join('')
    return { key: largest.key, label: shown }
}

/** What to tell the user, or null when the custom values are within the limits. */
export function recordSizeProblem(
    definition: FormDefinition,
    fields: Record<string, unknown>
): RecordSizeProblem | null {
    // The count first: it is cheap, and too many values make the text of the column slow too
    const count = countValues(fields)
    if (count > RECORD_FIELDS_MAX_VALUES) {
        const { key, label } = largestField(definition, fields, countValues)
        return {
            key,
            message: `The custom fields hold too much: ${count} values of at most ${RECORD_FIELDS_MAX_VALUES}, where each row and each cell of a table counts. "${label}" has the most. Remove some of it.`,
        }
    }
    const size = sizeOf(fields)
    if (size <= RECORD_FIELDS_MAX_BYTES) return null
    const { key, label } = largestField(definition, fields, sizeOf)
    return {
        key,
        message: `The custom fields are too large: ${inKilobytes(size)} of at most ${inKilobytes(RECORD_FIELDS_MAX_BYTES)}. "${label}" takes the most. Make it shorter.`,
    }
}
