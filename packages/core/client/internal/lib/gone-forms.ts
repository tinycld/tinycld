// The forms that the user does not see. An error that goes to one of them shows nowhere, so `handleMutationErrorsWithForm`
// must know them. The key of a form is its `setError`: each caller gives it, and the library keeps it for the life of the
// form.
const gone = new WeakSet<object>()
// Not in `gone`: the way back to a page must not bring back a form whose dialog stays hidden
const behind = new WeakSet<object>()

export function markFormGone(setError: object): void {
    gone.add(setError)
}

export function markFormLive(setError: object): void {
    gone.delete(setError)
}

/** On native a page stays mounted below the next one. `isBehind` is true while the page of the form is there. */
export function markFormBehind(setError: object, isBehind: boolean): void {
    if (isBehind) behind.add(setError)
    else behind.delete(setError)
}

export const isFormGone = (setError: object): boolean => gone.has(setError) || behind.has(setError)
