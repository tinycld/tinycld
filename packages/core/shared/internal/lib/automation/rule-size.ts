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
            // Without a pair for each key and without a place in the list for each text: a large rule has mostly short
            // texts, and the hook of a save has little time
            const items = value as Readonly<Record<string, unknown>>
            for (const key of Object.keys(items)) {
                characters += key.length
                const item = items[key]
                if (typeof item === 'string') {
                    count++
                    characters += item.length
                } else open.push(item)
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
 * The most that a save takes, in the builder and on the server. A rule with the most conditions and with 6 params in
 * each of 100 actions has 1,466 values.
 *
 * The `before` hook of a rule has 100 ms of CPU time, and our own checks take most of the time of a write. Measured on
 * a Mac at Ferrobase `661dfb358` (2026-12-31): the largest rule passes with a limit of 12 ms, and with 17 ms when the
 * machine is very busy. The limits stay because a slow machine needs much more. The copy of the row by the server is no
 * longer the main cost, so a change of Ferrobase does not remove them. A save that is too slow fails with
 * `hook_timeout`, and the client does not send it again.
 */
export const RULE_LIMITS = {
    actions: 100,
    /** The JSON values of the trigger, the conditions and the actions. */
    values: 1_500,
    /** The characters of the JSON of the same parts and of the name. */
    characters: 64 * 1024,
}

/** No rule that passed `problemOfSize` has a larger `size`. The one value more is the name. */
export const LARGEST_SIZE = 256 * (RULE_LIMITS.values + 1) + 2 * RULE_LIMITS.characters

// Server code has no `Intl`, so `toLocaleString` gives no commas there
const withCommas = (count: number) => String(count).replace(/\B(?=(\d{3})+$)/g, ',')

/** With the number that the rule has, so that the person knows how much must go. */
const tooLarge = (what: string, most: number, toDo: string) =>
    `This rule has ${what}. A rule has at most ${withCommas(most)}. ${toDo}`

/**
 * Whether the rule is sure to be over a limit, from its count alone. A rule that is only a little over the limit of the
 * characters is not: `checkedSize` finds it, and needs two times the time.
 */
export function isFarTooLarge(rule: RuleParts): boolean {
    if (Array.isArray(rule.actions) && rule.actions.length > RULE_LIMITS.actions) return true
    const { values, characters } = countOf(...valuesOf(rule))
    return values > RULE_LIMITS.values || characters > RULE_LIMITS.characters
}

/**
 * Which limit the rule is over, as a text for the person, or the `size` of a rule that is over none. One count gives
 * both, because the hook of a save has little time.
 */
export function checkedSize(rule: RuleParts): { problem: string } | { size: number } {
    const { actions, values, characters } = RULE_LIMITS
    if (Array.isArray(rule.actions) && rule.actions.length > actions) {
        const what = `${withCommas(rule.actions.length)} actions`
        return { problem: tooLarge(what, actions, 'Remove some, or make a second rule.') }
    }
    const parts = valuesOf(rule)
    const count = countOf(...parts)
    if (count.values > values) {
        const what = `${withCommas(count.values)} values in its trigger, conditions and actions`
        return { problem: tooLarge(what, values, 'Remove some, or make a second rule.') }
    }
    // A very long text needs no JSON, which takes time. Its length without the marks of the JSON is near enough
    const length =
        count.characters > 2 * characters
            ? count.characters
            : JSON.stringify([rule.name, ...parts]).length
    if (length > characters) {
        const what = `${withCommas(length)} characters in all its texts together`
        const over = length - characters
        const toDo = `Make its texts at least ${withCommas(over)} character${over === 1 ? '' : 's'} shorter.`
        return { problem: tooLarge(what, characters, toDo) }
    }
    return { size: sizeOf(rule.name) + memoryOf(count) }
}

/** Which limit the rule is over, as a text for the person, or null. */
export function problemOfSize(rule: RuleParts): string | null {
    const checked = checkedSize(rule)
    return 'problem' in checked ? checked.problem : null
}
