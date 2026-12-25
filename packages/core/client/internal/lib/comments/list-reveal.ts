/**
 * The scroll offset of the list that shows. A list that comes in the place of another one, or back after a load, an
 * error or an empty chip, starts at 0, and tells no scroll for that.
 */
export function createListOffset() {
    let shown: string | null = null
    let offset = 0
    return {
        /** Which list is on the screen now, or null for none. */
        show(list: string | null) {
            if (list === shown) return
            shown = list
            offset = 0
        },
        note(next: number) {
            offset = next
        },
        get: () => offset,
    }
}
