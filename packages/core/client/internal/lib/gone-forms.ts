// The forms that left the screen. An error that goes to one of them shows nowhere, so `handleMutationErrorsWithForm` must
// know them. The key of a form is its `setError`: each caller gives it, and the library keeps it for the life of the form.
const gone = new WeakSet<object>()

export function markFormGone(setError: object): void {
    gone.add(setError)
}

export function markFormLive(setError: object): void {
    gone.delete(setError)
}

export const isFormGone = (setError: object): boolean => gone.has(setError)
