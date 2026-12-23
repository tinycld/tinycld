import { markFormGone, markFormLive } from '@tinycld/core/client/internal/lib/gone-forms'
import { useLayoutEffect } from 'react'
import { useForm as useLibraryForm } from 'react-hook-form'

/**
 * `useForm` of React Hook Form. It also notes when the form leaves the screen: `handleMutationErrorsWithForm` then shows
 * a late refusal of the server as a message, because nobody sees the errors of the form.
 */
export const useForm: typeof useLibraryForm = props => {
    const form = useLibraryForm(props)
    const { setError } = form
    // Not `useEffect`: its cleanup can run after an answer that comes just after the form goes
    useLayoutEffect(() => {
        // StrictMode runs the cleanup one time while the form stays
        markFormLive(setError)
        return () => markFormGone(setError)
    }, [setError])
    return form
}
