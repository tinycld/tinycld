// The controls that open a drawer or a sheet. Web gives the focus back to them by itself. Native does not, so the owner
// of the layer calls one of these from `onRestoreFocus`, on native only.
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { createRef, type RefObject } from 'react'
import type { ViewInstance } from 'react-native'

type Opener = RefObject<ViewInstance | null>

/** The bell of the rail. */
export const notificationBell = createRef<ViewInstance>()

/** The "More" tab of a phone, which has the way to the notifications there. */
export const moreTab = createRef<ViewInstance>()

export function focusNotificationOpener(): void {
    const target = notificationBell.current ?? moreTab.current
    if (target) moveFocus(target)
}

let helpOpener: Opener | undefined

/** `undefined`: the help opens by another way, so an opener of before must not get the cursor. */
export function noteHelpOpener(opener: Opener | undefined): void {
    helpOpener = opener
}

/** One time for each open: another way to open the help notes nothing. */
export function focusHelpOpener(): void {
    const target = helpOpener?.current
    helpOpener = undefined
    if (target) moveFocus(target)
}
