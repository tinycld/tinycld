import { useState } from 'react'

/**
 * The first value that is not null, kept from then on. A builder opens on it: what goes later (a failed refetch, a lost
 * right) does not take the builder and its draft away. Only the user closes it.
 */
export function useLatch<T>(value: T | null): T | null {
    const [kept, setKept] = useState<T | null>(value)
    if (kept === null && value !== null) setKept(() => value)
    return kept
}
