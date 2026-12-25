// The limits of the definition of a report. Check both before you send a definition: the server parses a larger one before
// it can refuse it, and that can end in a time limit with no reason.
//
// Both are an interim for G120 in FERROBASE-GAPS.md: Ferrobase copies the whole record into and out of each `before` hook,
// and the hooks have 100 ms. The number of parts sets that cost, much more than the bytes.

/** The most bytes of the JSON text. */
export const MOST_DEFINITION_BYTES = 128 * 1024

/**
 * The most parts: each object, list, text, number, boolean and null is one, with the definition itself, and each key of an
 * object is one. An interim: with G120 in the pin, it goes back to 16,000 or away. With 16,000, a save most probably passed
 * the 100 ms on a slow CI runner: the client sends it again for 31 s with no message. The largest old report has 7,253.
 */
export const MOST_DEFINITION_PARTS = 10_000

/** The most characters of the title and of the description. */
export const MOST_TITLE = 200
export const MOST_DESCRIPTION = 2_000

const isParent = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Whether `definition` has more than `MOST_DEFINITION_PARTS`. With no recursion: a list can be very deep. */
export function hasTooManyParts(definition: unknown) {
    const open = isParent(definition) ? [definition] : []
    let count = 1
    for (let parent = open.pop(); parent !== undefined; parent = open.pop()) {
        const children: unknown[] = Array.isArray(parent) ? parent : Object.values(parent)
        count += Array.isArray(parent) ? children.length : 2 * children.length
        if (count > MOST_DEFINITION_PARTS) return true
        for (const child of children) if (isParent(child)) open.push(child)
    }
    return false
}
