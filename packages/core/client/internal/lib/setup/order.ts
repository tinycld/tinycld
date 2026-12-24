import { generateKeyBetween } from 'fractional-indexing'

/**
 * With keys of `fractional-indexing`, a package puts a step between two others and no other step gets a new key. A key is
 * valid when the library takes it as a lower limit.
 */
export function isValidOrderKey(key: string): boolean {
    try {
        generateKeyBetween(key, null)
        return true
    } catch {
        return false
    }
}

interface Ordered {
    id: string
    order: string | null
}

// Not `localeCompare`, which puts `Zz` after `a0`: these keys have the order of their code units
function compareText(a: string, b: string): number {
    if (a < b) return -1
    if (a > b) return 1
    return 0
}

/** The id decides for equal keys, so the place of a step does not depend on which file came first. */
export function compareStepOrder(a: Ordered, b: Ordered): number {
    if (a.order !== b.order) {
        if (a.order === null) return 1
        if (b.order === null) return -1
        return compareText(a.order, b.order)
    }
    return compareText(a.id, b.id)
}
