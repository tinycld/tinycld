// A value can be from before the limit of its field, or its field has none. Each manager loads the entries, so one such
// value whole in many of them would make the log slow, or too large to read.

const TEXT_MAX = 2_000
const LABEL_MAX = 200
/** A setting can have JSON of 64 KiB (`SETTING_BYTES` of `schema/limits.ts`), and the log keeps each such value whole. */
const JSON_MAX = 64 * 1024

/** The start of a long text, with a note of the full length. It never has half of a surrogate pair. */
function cutText(text: string, max: number): string {
    if (text.length <= max) return text
    const isInPair = /[\uD800-\uDBFF]/.test(text.charAt(max - 1))
    return `${text.slice(0, isInPair ? max - 1 : max)}… [cut, ${text.length} characters in all]`
}

export const cutLabel = (label: string | null) => label && cutText(label, LABEL_MAX)

/** A JSON value that is too long becomes the start of its JSON text. */
export function cutValue(value: unknown, isJson: boolean): unknown {
    if (typeof value === 'string' && !isJson) return cutText(value, TEXT_MAX)
    if (typeof value !== 'string' && typeof value !== 'object') return value
    const text = JSON.stringify(value)
    return text.length > JSON_MAX ? cutText(text, JSON_MAX) : value
}
