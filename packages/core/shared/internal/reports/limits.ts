// The limits of the definition of a report. Check both before you send a definition: the refusal of the client needs no
// server, and a save that is much too large ends in a time limit with no reason.
//
// Both are an interim for G120 of FERROBASE-GAPS.md. The `before` hook of a save pays for the parse of a new definition,
// and has 100 ms. The slowest definition inside the limits passes with 14 ms on an M4 Pro, also with the version of
// `version.ts`. Keep a factor of 6 or more for slow servers: with two times these numbers it needed 33 ms there, and saves
// failed on a CI runner. The parts set the time, not the bytes.

/** The most bytes of the JSON text. */
export const MOST_DEFINITION_BYTES = 128 * 1024

/**
 * The most parts: each object, list, text, number, boolean and null is one, with the definition itself, and each key of an
 * object is one. The largest old report has 7,253.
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
        const { length } = children
        count += Array.isArray(parent) ? length : 2 * length
        if (count > MOST_DEFINITION_PARTS) return true
        // By index: an iterator takes much of the time of a hook
        for (let i = 0; i < length; i++) {
            const child = children[i]
            if (isParent(child)) open.push(child)
        }
    }
    return false
}
