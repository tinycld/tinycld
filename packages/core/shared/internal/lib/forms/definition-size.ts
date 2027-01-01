// How large a form can be. The schema and the hook of `core/forms`, and the builder, use these.
// The schema reads this file, so its imports are relative
import { utf8Size } from '../utf8-size'
import type { FormDefinition } from './definition-schema'

/**
 * The most bytes of a definition, as the JSON text of what the schema of a form gives: the app sends that, and the server
 * stores it.
 *
 * The time of the `before` hook of `core/forms` sets the number: its own parse of the definition takes most of it. On a
 * developer machine, a save of each kind of form of this size passes with 25 ms for a hook, a quarter of its limit.
 * With 64 KiB a save does not end in 25 ms. The largest form, and the largest record of a host (256 KiB), need a
 * machine at most about 4 times slower than the development Mac. The correction of G120 makes this better: see "Next
 * pin raise" in `FERROBASE-GAPS.md`.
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
