// Some text inputs are no field of the user: the app gives them the focus to open the keyboard for another view, or to hold
// the focus in a layer. The kit must not ask for the keyboard for such an input (`keyboard-after-window.ts`).

const notOfUser = new WeakSet<object>()

/** The owner of such an input calls it one time, after the input is there. */
export function markAsNoUserField(input: object | null): void {
    if (input !== null) notOfUser.add(input)
}

export const isUserField = (input: object): boolean => !notOfUser.has(input)
