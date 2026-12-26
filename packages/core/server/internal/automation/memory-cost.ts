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

/**
 * The most memory in bytes that the read of the row of an event may take. The rules and the plans of the job come on top
 * (`PLANS_COST`). Measured at `c3f57962b` on a Mac: `long-text.test.ts` has the longest texts with more plans than that,
 * and passes with 14 of the 16 MiB for a call.
 *
 * One read gives 4 MiB of stored bytes at most. A text at this limit has 3.5 MB of UTF-8, so the limit cannot rise much.
 */
export const MAX_ROW_READ = 10 * 1024 * 1024

/**
 * What one character takes while a job reads a row, in bytes. Measured at `6fcd7676`, for a personal rule and for one of
 * the organization: 1,500,000 Latin characters took 4,465 KiB, 1,250,000 with one other character beside them 8,591 KiB,
 * and 800,000 that are not Latin 7,091 KiB.
 */
const READ_OF_ASCII = 3
/** With the bytes of UTF-8 on top, which are three at most. */
const READ_OF_OTHER = 6

/** The stored bytes that one read gives, less some for the numbers, the dates and the ids of the row. */
const MAX_STORED = 4 * 1024 * 1024 - 10_000

const bytesOf = (texts: string[]) =>
    texts.reduce((sum, text) => sum + new TextEncoder().encode(text).length, 0)

/**
 * Whether a job cannot read the row. The texts count with no escapes, and the JSON values only beside long texts: the
 * hook of a write of many records has no time for more. So a row with short texts and some MiB of JSON is not found here.
 */
export function isTooLargeToRead(row: Readonly<Record<string, unknown>>): boolean {
    const values = Object.values(row)
    const texts = values.filter(value => typeof value === 'string')
    const characters = texts.reduce((sum, text) => sum + text.length, 0)
    if (characters * (READ_OF_OTHER + 3) <= MAX_ROW_READ / 2) return false
    const bytes = bytesOf(texts)
    const isAscii = bytes === characters
    const read = isAscii ? READ_OF_ASCII * characters : READ_OF_OTHER * characters + bytes
    if (read > MAX_ROW_READ) return true
    const objects = values.filter(value => typeof value === 'object' && value !== null)
    return bytes + bytesOf(objects.map(value => JSON.stringify(value))) > MAX_STORED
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
