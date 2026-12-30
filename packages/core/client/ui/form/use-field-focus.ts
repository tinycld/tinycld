import { focusField } from '@tinycld/core/client/internal/lib/forms/focus-field'
import {
    createContext,
    type Ref,
    type RefObject,
    useCallback,
    useLayoutEffect,
    useRef,
} from 'react'
import type { HostInstance } from 'react-native'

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

/** `useFocusOnError` for a control that this component draws. Gives the ref for it. `callerRef` gets the control too. */
export function useFieldFocus<T extends HostInstance>(field: BoundField, callerRef?: Ref<T>) {
    const control = useRef<T | null>(null)
    useFocusOnError(field, () => control.current)
    return useCallback(
        (node: T | null) => {
            control.current = node
            if (typeof callerRef === 'function') callerRef(node)
            else if (callerRef) callerRef.current = node
        },
        [callerRef]
    )
}
