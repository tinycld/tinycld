import { IsFocusedContext } from '@react-navigation/native'
import {
    markFormBehind,
    markFormGone,
    markFormLive,
} from '@tinycld/core/client/internal/lib/gone-forms'
import { useIsAbandoned } from '@tinycld/core/client/ui/overlay/covered'
import { use, useCallback, useLayoutEffect } from 'react'
import {
    get,
    type Controller as LibraryController,
    useController as useLibraryController,
    useFieldArray as useLibraryFieldArray,
    useForm as useLibraryForm,
} from 'react-hook-form'

/** Not `useIsFocused`, which throws outside of all pages. There, and in a dialog on native, nothing is in front. */
const useIsPageBehind = () => use(IsFocusedContext) === false

/**
 * `useForm` of React Hook Form. It also notes when the form leaves the screen: `handleMutationErrorsWithForm` then shows
 * a late refusal of the server as a message, because nobody sees the errors of the form.
 */
export const useForm: typeof useLibraryForm = props => {
    const form = useLibraryForm(props)
    const { setError } = form
    const isAbandoned = useIsAbandoned()
    const isBehind = useIsPageBehind()
    // Not `useEffect`: its cleanup can run after an answer that comes just after the form goes
    useLayoutEffect(() => {
        // StrictMode runs the cleanup one time while the form stays
        if (isAbandoned) markFormGone(setError)
        else markFormLive(setError)
        return () => markFormGone(setError)
    }, [setError, isAbandoned])
    useLayoutEffect(() => markFormBehind(setError, isBehind), [setError, isBehind])
    return form
}

/**
 * `useController` of React Hook Form. The form of a dialog is most often above the dialog, where `useForm` cannot know
 * that the user left it. Its fields are inside, so they note it for the form. The same is true for the form of a layout,
 * with its fields on a page.
 */
export const useController: typeof useLibraryController = props => {
    const controller = useLibraryController(props)
    const setError = props.control?.setError
    const isAbandoned = useIsAbandoned()
    const isBehind = useIsPageBehind()
    useLayoutEffect(() => {
        if (setError === undefined) return
        if (isAbandoned) markFormGone(setError)
        // The same form can open again
        else markFormLive(setError)
    }, [setError, isAbandoned])
    useLayoutEffect(() => {
        if (setError !== undefined) markFormBehind(setError, isBehind)
    }, [setError, isBehind])
    const { control, name } = props
    // The library keeps the control of a field that left the screen, or whose input has another name now. A refused
    // submit would stop at it, or give the focus to a good field.
    useLayoutEffect(
        () => () => {
            const field = get(control?._fields, name)?._f
            if (field) field.ref = { name }
        },
        [control, name]
    )
    return controller
}

/** `Controller` of React Hook Form, on the `useController` above. */
export const Controller: typeof LibraryController = props => props.render(useController(props))

const STAYS = { shouldFocus: false }

/**
 * `useFieldArray` of React Hook Form. A new row takes no focus: the library gives it to the first input of the row, and
 * the user who presses "Add" two times would lose the button. For a row to type in at once, give `{ shouldFocus: true }`.
 */
export const useFieldArray: typeof useLibraryFieldArray = props => {
    const list = useLibraryFieldArray(props)
    const { append, prepend, insert } = list
    return {
        ...list,
        append: useCallback((rows, options = STAYS) => append(rows, options), [append]),
        prepend: useCallback((rows, options = STAYS) => prepend(rows, options), [prepend]),
        insert: useCallback(
            (index, rows, options = STAYS) => insert(index, rows, options),
            [insert]
        ),
    }
}
