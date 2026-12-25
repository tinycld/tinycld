import type { Steps } from './turns'

// The longest common subsequence of two lists of numbers. A number stands for one block or one word.

/** The same number for the same text, in both lists of a compare. */
export function interner(): (text: string) => number {
    const ids = new Map<string, number>()
    return text => {
        let id = ids.get(text)
        if (id === undefined) {
            id = ids.size
            ids.set(text, id)
        }
        return id
    }
}

// The equal start needs no table. The equal end does: without it, other pairs among equal ones would be chosen.
function equalStart(a: Int32Array, b: Int32Array): number {
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1
    return start
}

/** The number of cells that `lcsPairs` computes: the measure of its work. */
export function lcsCells(a: Int32Array, b: Int32Array): number {
    const start = equalStart(a, b)
    return (a.length - start) * (b.length - start)
}

/** The cells that `lcsPairs` computes between two stops. */
const CELLS_OF_STEP = 20_000

/**
 * The index pairs of a longest common subsequence, in order. It keeps one bit for each cell, not the lengths: whether a
 * step in `a` loses nothing. A large table takes long, so it stops between rows, see `turns`.
 */
export function* lcsPairs(a: Int32Array, b: Int32Array): Steps<[number, number][]> {
    const start = equalStart(a, b)
    const pairs: [number, number][] = []
    for (let i = 0; i < start; i += 1) pairs.push([i, i])
    const n = a.length - start
    const m = b.length - start
    const skips = new Uint8Array(Math.ceil((n * m) / 8))
    let prev = new Int32Array(m + 1)
    let cur = new Int32Array(m + 1)
    let cells = 0
    for (let i = n - 1; i >= 0; i -= 1) {
        cells += m
        if (cells >= CELLS_OF_STEP) {
            cells = 0
            yield
        }
        const word = a[start + i]
        for (let j = m - 1; j >= 0; j -= 1) {
            if (word === b[start + j]) cur[j] = prev[j + 1] + 1
            else if (prev[j] >= cur[j + 1]) {
                cur[j] = prev[j]
                const cell = i * m + j
                skips[cell >> 3] |= 1 << (cell & 7)
            } else cur[j] = cur[j + 1]
        }
        const done = prev
        prev = cur
        cur = done
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
        const cell = i * m + j
        if (a[start + i] === b[start + j]) {
            pairs.push([start + i, start + j])
            i += 1
            j += 1
        } else if (skips[cell >> 3] & (1 << (cell & 7))) i += 1
        else j += 1
    }
    return pairs
}
