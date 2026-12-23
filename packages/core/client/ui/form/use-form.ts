import { markFormGone, markFormLive } from '@tinycld/core/client/internal/lib/gone-forms'
import { useIsAbandoned } from '@tinycld/core/client/ui/overlay/covered'
import { useLayoutEffect } from 'react'
import {
    type Controller as LibraryController,
    useController as useLibraryController,
    useForm as useLibraryForm,
} from 'react-hook-form'

/**
 * `useForm` of React Hook Form. It also notes when the form leaves the screen: `handleMutationErrorsWithForm` then shows
 * a late refusal of the server as a message, because nobody sees the errors of the form.
 */
export const useForm: typeof useLibraryForm = props => {
    const form = useLibraryForm(props)
    const { setError } = form
    const isAbandoned = useIsAbandoned()
    // Not `useEffect`: its cleanup can run after an answer that comes just after the form goes
    useLayoutEffect(() => {
        // StrictMode runs the cleanup one time while the form stays
        if (isAbandoned) markFormGone(setError)
        else markFormLive(setError)
        return () => markFormGone(setError)
    }, [setError, isAbandoned])
    return form
}

/**
 * `useController` of React Hook Form. The form of a dialog is most often above the dialog, where `useForm` cannot know
 * that the user left it. Its fields are inside, so they note it for the form.
 */
export const useController: typeof useLibraryController = props => {
    const controller = useLibraryController(props)
    const setError = props.control?.setError
    const isAbandoned = useIsAbandoned()
    useLayoutEffect(() => {
        if (setError === undefined) return
        if (isAbandoned) markFormGone(setError)
        // The same form can open again
        else markFormLive(setError)
    }, [setError, isAbandoned])
    return controller
}

/** `Controller` of React Hook Form, on the `useController` above. */
export const Controller: typeof LibraryController = props => props.render(useController(props))
