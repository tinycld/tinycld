import { showField } from '@tinycld/core/client/internal/components/show-field'
import { onDrawn } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { focusField } from '@tinycld/core/client/internal/lib/forms/focus-field'
import {
    createContext,
    type Ref,
    type RefObject,
    useCallback,
    useLayoutEffect,
    useRef,
} from 'react'
import { type HostInstance, Platform } from 'react-native'

/** The cell around a field of a `FormRenderer`. It is the place of a field whose input has no ref of its own. */
export const FieldCellContext = createContext<RefObject<HostInstance | null> | null>(null)

interface BoundField {
    /** `field.ref` of `useController`. */
    ref: (control: { focus: () => void }) => void
}

/**
 * Tells React Hook Form what takes the focus when a submit finds a bad value in the field. `find` gives the control, or
 * the view around the controls of the field.
 */
export function useFocusOnError({ ref }: BoundField, find: () => HostInstance | null): void {
    // After each render: `reset` forgets the control, and React calls a ref only for a new element
    useLayoutEffect(() => {
        ref({
            focus: () => {
                const control = find()
                if (control) focusField(control)
            },
        })
    })
}

interface FieldFocusOptions<T> {
    /** Gets the control too. */
    callerRef?: Ref<T>
    /** False for an input that is locked, such as while the form is busy. */
    isEditable?: boolean
}

/**
 * `useFocusOnError` for a control that this component draws. Gives the ref for it.
 *
 * React Hook Form asks for the focus before the form shows that it is not busy any more. A phone refuses the focus to a
 * locked text input, and React Native does not try that input again. So a locked input takes the focus when the phone has
 * drawn that it is open again.
 */
export function useFieldFocus<T extends HostInstance>(
    field: BoundField,
    { callerRef, isEditable = true }: FieldFocusOptions<T> = {}
) {
    const control = useRef<T | null>(null)
    const isFocusOwed = useRef(false)
    const stopWaiting = useRef<(() => void) | null>(null)
    useLayoutEffect(() => {
        if (!isFocusOwed.current || !isEditable) return
        isFocusOwed.current = false
        stopWaiting.current = onDrawn(() => {
            stopWaiting.current = null
            if (control.current) focusField(control.current)
        })
    })
    useLayoutEffect(
        () => () => {
            stopWaiting.current?.()
            stopWaiting.current = null
        },
        []
    )
    useFocusOnError(field, () => {
        if (Platform.OS === 'web') return control.current
        if (!isEditable) {
            isFocusOwed.current = true
            // A field that stays locked can only come into view
            if (control.current) showField(control.current)
            return null
        }
        // React Hook Form asks two times, and the second time can be before the phone has drawn the open input
        return stopWaiting.current ? null : control.current
    })
    return useCallback(
        (node: T | null) => {
            control.current = node
            if (typeof callerRef === 'function') callerRef(node)
            else if (callerRef) callerRef.current = node
        },
        [callerRef]
    )
}
