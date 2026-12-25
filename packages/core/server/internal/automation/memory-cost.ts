// How much of the 16 MiB of a job a JSON value takes. The bytes of its text do not say it: many small values take much more
// memory than one long text with as many bytes.
//
// All the numbers are here, so that another formula replaces only this file. Measured at `6fcd7676`, with a run whose
// step reads its plan and its rule, and writes its result. The plan that filled the memory had:
// - 3,750 small actions, in the last step (3,594 passed). Its cost is 2.1 MiB;
// - a text of 1,075,000 characters, in the first of two steps (962,500 passed). Its cost is 2.1 MiB too. A Latin text
//   alone had 3.7 million, but with one other character in the plan, each character of its JSON takes two bytes;
// - 6,625 answers with a short text, in the first of two steps (6,157 passed);
// - a list of 46,563 short texts, in the last step (34,375 passed).

/** An object, a list, a text, a number and so on. */
const COST_OF_VALUE = 100
/** The engine keeps a text with one byte for each character only while all of them are Latin-1. */
export const BYTES_OF_CHARACTER = 2

/**
 * The most that a plan costs. The smallest plan that filled the memory cost three times as much: a step also has the full
 * record in its memory, and what the action does.
 */
export const MAX_PLAN_COST = 640 * 1024

/** With the escapes: a control character has six characters in JSON. Some MiB of text get no copy for it. */
const lengthInJson = (text: string) =>
    text.length > MAX_PLAN_COST ? text.length : JSON.stringify(text).length

/** The cost of a JSON value, about in bytes. */
export function memoryCost(value: unknown): number {
    if (typeof value === 'string') return COST_OF_VALUE + BYTES_OF_CHARACTER * lengthInJson(value)
    if (typeof value !== 'object' || value === null) return COST_OF_VALUE
    let cost = COST_OF_VALUE
    if (Array.isArray(value)) {
        for (const item of value) cost += memoryCost(item)
        return cost
    }
    for (const [key, item] of Object.entries(value)) {
        cost += BYTES_OF_CHARACTER * key.length + memoryCost(item)
    }
    return cost
}

const STEP_OF_SIZE = 10_000

/**
 * About the bytes of a row in the memory of a step. A text counts with no escapes: it is no JSON there. The owner of the
 * rule reads this number in the plan, and it has the fields that no action shows. So it is a round one, which hides the
 * length of a short secret in one plan. It does not hide it in a rule of the organization: an owner or an admin who can
 * write the row can make another field longer step by step, and see at which length the number changes. This gives only the
 * length, and nobody else reads the plan.
 */
export function sizeOfRow(row: Readonly<Record<string, unknown>>): number {
    let size = 0
    for (const value of Object.values(row)) {
        size += typeof value === 'string' ? BYTES_OF_CHARACTER * value.length : memoryCost(value)
    }
    return size - (size % STEP_OF_SIZE)
}
