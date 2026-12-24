// Some text inputs are no field of the user: the app gives them the focus for a moment, to open the keyboard for another
// view. The kit must not give the focus to such an input again (`keyboard-after-window.native.ts`).

const notOfUser = new WeakSet<object>()

/** The owner of such an input calls it one time, after the input is there. */
export function markAsNoUserField(input: object | null): void {
    if (input !== null) notOfUser.add(input)
}

export const isUserField = (input: object): boolean => !notOfUser.has(input)
