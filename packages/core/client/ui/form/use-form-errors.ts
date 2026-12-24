import { type Control, type FieldErrors, type FieldValues, useFormState } from 'react-hook-form'

/**
 * The errors of a form, in a new object after each change. Use it for errors that a component shows as a whole, such as
 * in a `FormErrorSummary`. An input of `ui/form` shows its own error and does not need it.
 *
 * React Hook Form writes an error that comes after the submit, such as a refusal of the server, into the object that it
 * gave before. Compiled code sees no change in that object and draws nothing new. Only the outer object is new here, so
 * give a component this object or a text, and not a part such as `errors.rows`.
 */
export function useFormErrors<T extends FieldValues>({
    control,
}: {
    control: Control<T>
}): FieldErrors<T> {
    return copyOfErrors(useFormState({ control }))
}

// A function of its own, so that the compiler keeps the copy by the state, which is new after each change. With the copy
// in the hook, it would keep it by `state.errors`, which stays the same object.
function copyOfErrors<T extends FieldValues>(state: { errors: FieldErrors<T> }) {
    return { ...state.errors }
}
