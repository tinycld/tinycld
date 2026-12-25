// How large the custom fields of one record can be. The hooks of a form host and the form of a record use these.
import type { FormDefinition } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { grouped, shortName } from '@tinycld/core/shared/internal/lib/forms/messages'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

/**
 * The most values of the JSON column of the custom fields of a record: each object, list, text, number, true, false and
 * null counts one. The time of the checks of a hook grows with this number more than with the bytes.
 *
 * An interim limit: the owner wants no limits of the form engine. Raise or remove it with G120 and G123 of Ferrobase.
 *
 * On a developer machine, a write with this number of values, the most bytes and the largest form passes with 25 ms for a
 * hook, a quarter of its limit. A slow server is about four times slower.
 */
export const RECORD_FIELDS_MAX_VALUES = 3_000

/**
 * The most bytes of that column, as JSON text. Ferrobase makes a copy of the record in each `before` hook (G120).
 *
 * An interim limit, as the one above: raise or remove it with G120 and G123.
 */
export const RECORD_FIELDS_MAX_BYTES = 128 * 1024

type Fields = Readonly<Record<string, unknown>>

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
    /** The person can see that field. If not, the message is about the whole form. */
    isShown: boolean
    message: string
}

/** The whole column, because the server stores and checks it as a whole. */
export interface RecordSize {
    definition: FormDefinition
    /** The column after the write, also with the values that the form does not have. */
    fields: Fields
    /** The column before the write. */
    stored: Fields | null
    /** The fields that a rule hides, which only the form of a record knows. */
    hidden?: ReadonlySet<string>
}

/** The field with the largest `measure`, and what the person can do about it. */
function largestField(
    { definition, fields, hidden }: RecordSize,
    measure: (value: unknown) => number,
    advice: string
) {
    let largest = { key: '', size: 0 }
    for (const [key, value] of Object.entries(fields)) {
        const size = measure(value)
        if (size > largest.size) largest = { key, size }
    }
    const { key } = largest
    const field = definition.fields.find(f => f.key === key)
    const name = shortName(field?.label ?? key)
    if (field === undefined) {
        const text = `The most is in "${name}", a field that an earlier form of this record had. Open the record with a form that has this field, and make it smaller there. If no form has it, an admin can first add a field with the label "${name}" to a form.`
        return { key, isShown: false, text }
    }
    if (hidden?.has(key)) {
        const text = `The most is in "${name}", which a rule of the form hides now. Change what hides it, or make another field smaller.`
        return { key, isShown: false, text }
    }
    return { key, isShown: true, text: `The most is in "${name}". ${advice}` }
}

/**
 * What to tell the user, or null when the custom values are within the limits. A column that was above a limit before the
 * write can stay so, and get smaller in steps, but it cannot grow.
 */
export function recordSizeProblem(size: RecordSize): RecordSizeProblem | null {
    const { fields, stored } = size
    const isAbove = (measure: (value: unknown) => number, now: number, max: number) =>
        now > max && (stored === null || now > measure(stored))
    // The count first: it is cheap, and too many values make the text of the column slow too
    const count = countValues(fields)
    if (isAbove(countValues, count, RECORD_FIELDS_MAX_VALUES)) {
        const { text, ...place } = largestField(size, countValues, 'Remove some of it.')
        const message = `The custom fields hold too much: ${grouped(count)} values of at most ${grouped(RECORD_FIELDS_MAX_VALUES)}, where each row and each cell of a table counts. ${text}`
        return { ...place, message }
    }
    const bytes = sizeOf(fields)
    if (!isAbove(sizeOf, bytes, RECORD_FIELDS_MAX_BYTES)) return null
    const { text, ...place } = largestField(size, sizeOf, 'Make it shorter.')
    const message = `The custom fields are too large: ${inKilobytes(bytes)} of at most ${inKilobytes(RECORD_FIELDS_MAX_BYTES)}. ${text}`
    return { ...place, message }
}
