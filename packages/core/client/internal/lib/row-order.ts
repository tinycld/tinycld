export type Direction = 'up' | 'down'

type IsFixed<T> = (item: T, index: number) => boolean

/** The places that a row can take: those of the rows that are not fixed. */
const freePlaces = <T>(list: readonly T[], isFixed: IsFixed<T>): number[] =>
    list.flatMap((item, index) => (isFixed(item, index) ? [] : [index]))

/**
 * `list` with the row `from` in the place `to`. A fixed row does not move, and no row takes the place of one. A row can
 * go across a fixed one, which then shifts by one place: a drag does the same.
 */
export function moveItem<T>(
    list: readonly T[],
    from: number,
    to: number,
    isFixed: IsFixed<T>
): T[] {
    const places = freePlaces(list, isFixed)
    if (!places.includes(from) || !places.includes(to)) return [...list]
    const others = list.filter((_, index) => index !== from)
    return [...others.slice(0, to), ...list.slice(from, from + 1), ...others.slice(to)]
}

/** Where one step in `direction` puts the row `from`, or null when it cannot go there. */
export function nextPlace<T>(
    list: readonly T[],
    from: number,
    direction: Direction,
    isFixed: IsFixed<T>
): number | null {
    const places = freePlaces(list, isFixed)
    const own = places.indexOf(from)
    if (own === -1) return null
    return places[direction === 'up' ? own - 1 : own + 1] ?? null
}

export const isSameOrder = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((key, index) => key === b[index])

/**
 * The orders that a list gave to its caller and that did not come back, oldest first, after the caller changed the rows
 * from `before` to `now`. An order that comes back also ends the ones before it. Each other change is one of the caller,
 * such as a refused save, and no order of the list applies after it.
 */
export function settleOrders(
    given: readonly string[][],
    before: readonly string[],
    now: readonly string[]
): readonly string[][] {
    if (isSameOrder(before, now)) return given
    const index = given.findLastIndex(order => isSameOrder(order, now))
    return index === -1 ? [] : given.slice(index + 1)
}
