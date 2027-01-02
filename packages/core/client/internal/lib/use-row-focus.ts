import type { Direction } from '@tinycld/core/client/internal/lib/row-order'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { type RefObject, useLayoutEffect, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/** The parts of a row that can have the focus when the user moves the row. */
export type RowControl = Direction | 'handle'
export type RowControls = Record<RowControl, RefObject<ViewInstance | null>>

interface RowFocusOptions {
    /** The place of the row in the list of the caller. */
    place: number
    /** The buttons that can move the row now. */
    canMove: Record<Direction, boolean>
    controls: RowControls
}

/**
 * On web: the focus is in this row, or nowhere. A browser can take the focus from a disabled button with no blur event,
 * and the user can be in another part of the page after that.
 */
function isFocusFree(controls: RowControls): boolean {
    if (Platform.OS !== 'web') return false
    const active: unknown = document.activeElement
    const isOwn = Object.values(controls).some(({ current }) => current === active)
    return active === null || active === document.body || isOwn
}

/**
 * Keeps the focus on the controls of a row when the order changes: by a step, a refused save or another device. A button
 * that becomes disabled loses the focus, so the other button of the row gets it.
 */
export function useRowFocus({ place, canMove, controls }: RowFocusOptions) {
    // On web: the button with the focus. A change of the page does not clear it, only the user does
    const held = useRef<Direction | null>(null)
    // On native, which does not tell where the cursor of the screen reader is: the control of a step with no result yet
    const stepped = useRef<{ control: RowControl; place: number } | null>(null)

    const isUsable = (control: RowControl) => control === 'handle' || canMove[control]
    function focus(control: RowControl): void {
        const target = [control, 'up' as const, 'down' as const].find(isUsable)
        const element = target && controls[target].current
        if (element) moveFocus(element)
    }

    useLayoutEffect(() => {
        if (held.current !== null && !canMove[held.current]) {
            if (isFocusFree(controls)) focus(held.current)
            else held.current = null
        }
        if (stepped.current === null || stepped.current.place === place) return
        const { control } = stepped.current
        stepped.current = null
        focus(control)
    })

    return {
        noteStep(control: RowControl): void {
            if (Platform.OS !== 'web') stepped.current = { control, place }
        },
        /** The save of the step failed: a later change of the order is not its result. */
        dropStep(): void {
            stepped.current = null
        },
        noteFocus(control: Direction): void {
            if (Platform.OS === 'web') held.current = control
        },
        noteBlur(control: Direction): void {
            if (Platform.OS !== 'web') return
            // The user went to another window, and the browser gives the focus back after that
            const active: unknown = document.activeElement
            if (active !== controls[control].current) held.current = null
        },
    }
}
