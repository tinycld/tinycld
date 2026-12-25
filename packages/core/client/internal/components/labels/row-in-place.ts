/**
 * The row that gets the focus after a dialog of the row `id`: that row, or when it is gone, the one that took its place. For
 * the last row, that is the one before it. A person who deletes several rows then keeps the place.
 *
 * `before` has the ids of the list when the dialog opened, and `now` those that can get the focus.
 */
export function rowInPlaceOf(id: string, before: string[], now: string[]): string | undefined {
    const left = new Set(now)
    if (left.has(id)) return id
    const place = before.indexOf(id)
    const isLeft = (other: string) => left.has(other)
    return before.slice(place + 1).find(isLeft) ?? before.slice(0, place).findLast(isLeft)
}
