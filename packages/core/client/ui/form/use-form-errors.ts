import { useMemo } from 'react'
import {
    type FieldErrors,
    type FieldValues,
    type UseFormStateProps,
    useFormState,
} from 'react-hook-form'

type FormErrorsProps<T extends FieldValues> = Required<Pick<UseFormStateProps<T>, 'control'>> &
    // Only the errors of these paths. Without it, all errors of the form.
    Pick<UseFormStateProps<T>, 'name'>

/**
 * The errors of a form, in a new object after each change. Use it for errors that a component shows as a whole, such as
 * in a `FormErrorSummary`. An input of `ui/form` shows its own error and does not need it.
 *
 * React Hook Form writes an error that comes after the submit, such as a refusal of the server, into the object that it
 * gave before. Compiled code sees no change in that object and draws nothing new. Only the outer object is new here, so
 * give a component this object or a text, and not a part such as `errors.rows`.
 */
export function useFormErrors<T extends FieldValues>(props: FormErrorsProps<T>): FieldErrors<T> {
    // The compiler would keep the copy by `state.errors`, which is the object that does not change
    'use no memo'
    const state = useFormState(props)
    return useMemo(() => ({ ...state.errors }), [state])
}
