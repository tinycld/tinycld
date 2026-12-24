// How large a rule is, and how large it can be. The builder and the server use the same limits.

/**
 * How many JSON values these are, with all that is in them, and how many characters their texts and their keys have. It
 * uses no recursion, because a value of a client can be very deep, and it makes no JSON text, which costs more.
 */
export function countOf(...values: unknown[]): { values: number; characters: number } {
    const open = [...values]
    let count = 0
    let characters = 0
    while (open.length > 0) {
        const value = open.pop()
        count++
        if (typeof value === 'string') characters += value.length
        else if (Array.isArray(value)) for (const item of value) open.push(item)
        else if (typeof value === 'object' && value !== null) {
            for (const [key, item] of Object.entries(value)) {
                characters += key.length
                open.push(item)
            }
        }
    }
    return { values: count, characters }
}

const memoryOf = (count: ReturnType<typeof countOf>) => 256 * count.values + 2 * count.characters

/**
 * About the bytes of memory that these values take in server code: measured, a little too high and never too low. A read
 * or a write of a rule costs time and memory by this number, and not by the length of its JSON: small values cost most.
 */
export const sizeOf = (...values: unknown[]): number => memoryOf(countOf(...values))

/** The parts of a rule that a person can make large, as the row has them. */
export interface RuleParts {
    name: unknown
    trigger_config?: unknown
    conditions?: unknown
    actions?: unknown
}

const valuesOf = ({ trigger_config, conditions, actions }: RuleParts) => [
    trigger_config ?? null,
    conditions ?? null,
    actions ?? null,
]

/** `size` of a row of `core/rules`. */
export const sizeOfRule = (rule: RuleParts): number => sizeOf(rule.name, ...valuesOf(rule))

/**
 * The most that a save takes. No real rule comes near. Each write of a rule copies all its values some times, and the
 * hooks of a write have 100 ms.
 *
 * These numbers are interim. They rise when the pin has G120, a `before` hook that does not copy the full record, and
 * G123, a read that names its fields.
 */
export const RULE_LIMITS = {
    actions: 200,
    /** The JSON values of the trigger, the conditions and the actions. */
    values: 5_000,
    /** The characters of the JSON of the same parts and of the name. */
    characters: 64 * 1024,
}

/** No rule that passed `problemOfSize` has a larger `size`. The one value more is the name. */
export const LARGEST_SIZE = 256 * (RULE_LIMITS.values + 1) + 2 * RULE_LIMITS.characters

// Server code has no `Intl`, so `toLocaleString` gives no commas there
const withCommas = (count: number) => String(count).replace(/\B(?=(\d{3})+$)/g, ',')

/** Which limit the rule is over, as a text for the person, or null. */
export function problemOfSize(rule: RuleParts): string | null {
    const { actions, values, characters } = RULE_LIMITS
    if (Array.isArray(rule.actions) && rule.actions.length > actions) {
        return `This rule has more than ${withCommas(actions)} actions, which is the most. Remove some, or make a second rule.`
    }
    const parts = valuesOf(rule)
    const count = countOf(...parts)
    if (count.values > values) {
        return `This rule has more than ${withCommas(values)} values in its trigger, conditions and actions, which is the most. Remove some, or make a second rule.`
    }
    const isTooLong = () => JSON.stringify([rule.name, ...parts]).length > characters
    // The first test is for speed: it needs no JSON of a very long text
    if (count.characters > characters || isTooLong()) {
        return `This rule has more than ${withCommas(characters)} characters in all its texts together, which is the most. Make its texts shorter.`
    }
    return null
}
