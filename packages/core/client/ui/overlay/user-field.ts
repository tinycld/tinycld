// Some text inputs are no field of the user: the app gives them the focus to open the keyboard for another view, or to hold
// the focus in a layer. The kit must not ask for the keyboard for such an input (`keyboard-after-window.ts`).

const notOfUser = new WeakSet<object>()

/** The owner of such an input calls it one time, after the input is there. */
export function markAsNoUserField(input: object | null): void {
    if (input !== null) notOfUser.add(input)
}

export const isUserField = (input: object): boolean => !notOfUser.has(input)

// On native, the view of a field with `autoFocus` takes the focus at its mount, and JavaScript hears of it only with the
// later focus event. So each such field of the kit is counted at its commit. Another count after a change means that a
// field asked for the focus in it. A count and no flag, so that nothing has to end it.
let autoFocusFields = 0

export function noteAutoFocusField(): void {
    autoFocusFields++
}

export const autoFocusFieldCount = (): number => autoFocusFields
