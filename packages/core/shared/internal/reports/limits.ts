// The limits of the definition of a report. Check both before you send a definition: the refusal of the client needs no
// server, and a save that is much too large ends in a time limit with no reason.
//
// Both are an interim. The hook of a save parses a new definition, and has 100 ms. The slowest definition inside the limits
// needs less than 33 ms on an M4 Pro, and a CI runner needed 2.5 times as long for the save of a rule. The job that checks
// the saved reports sets the parts too: in 16 MiB, it loads a definition with 21,600 parts, and not one with 26,900 (G125
// in FERROBASE-GAPS.md).

/** The most bytes of the JSON text. */
export const MOST_DEFINITION_BYTES = 256 * 1024

/**
 * The most parts: each object, list, text, number, boolean and null is one, with the definition itself, and each key of an
 * object is one. The largest old report has 7,253.
 */
export const MOST_DEFINITION_PARTS = 20_000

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
