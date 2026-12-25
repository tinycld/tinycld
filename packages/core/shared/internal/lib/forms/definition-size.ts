// How large a form can be. The hook of `core/forms` and the builder use these.
import type { FormDefinition } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

/**
 * The most bytes of a definition, as the JSON text of what the schema gives: the app sends that, and the server stores
 * it.
 *
 * An interim limit: the owner wants no limits of the form engine. Ferrobase makes a copy of the record in each `before`
 * hook (G120), so the hook cannot finish its check of a much larger form in its time. Raise or remove it with G120 and
 * G123.
 *
 * The time of the hook sets the number: on a developer machine, a save of each kind of form of this size passes with 25 ms
 * for a hook, a quarter of its limit. A slow server is about four times slower. With 64 KiB it did not end in time there.
 */
export const DEFINITION_MAX_BYTES = 32 * 1024

export const isDefinitionTooLarge = (json: string) => utf8Size(json) > DEFINITION_MAX_BYTES

const LABEL_SHOWN = 60
const sizeOf = (value: unknown) => utf8Size(JSON.stringify(value))
const inKilobytes = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`

/** The part that takes the most bytes, and what to do about it. */
function largestPart({ fields, rules }: FormDefinition): string {
    let largest = { label: '', bytes: 0 }
    for (const field of fields) {
        const bytes = sizeOf(field)
        if (bytes <= largest.bytes) continue
        const label = field.kind === 'builtin' ? field.key : field.label
        largest = { label, bytes }
    }
    const ofRules = sizeOf(rules)
    if (ofRules > largest.bytes) {
        return `The rules take the most (${inKilobytes(ofRules)}). Remove rules, or options that rules give.`
    }
    const characters = [...largest.label]
    const label =
        characters.length > LABEL_SHOWN
            ? `${characters.slice(0, LABEL_SHOWN).join('')}…`
            : largest.label
    return `The field "${label}" takes the most (${inKilobytes(largest.bytes)}). Make its options and texts shorter, or remove it.`
}

/** What to tell the owner before a save, or null when the definition is within the limit. */
export function definitionSizeProblem(definition: FormDefinition): string | null {
    const json = JSON.stringify(definition)
    if (!isDefinitionTooLarge(json)) return null
    return `The form is too large to save: ${inKilobytes(utf8Size(json))} of at most ${inKilobytes(DEFINITION_MAX_BYTES)}. ${largestPart(definition)}`
}
