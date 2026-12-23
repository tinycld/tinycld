import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { APP_KEYBOARD_INSET } from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import type { PostEditorMessage } from '@tinycld/core/client/lib/editor/webview-editor-commands'
import { keyboardOverlap } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { useEffect } from 'react'
import { Keyboard, type KeyboardEvent, Platform } from 'react-native'

/** Between the caret and the keyboard. */
const GAP_PX = 10

/** The box of the editor in the window, or null when it cannot be measured. */
export type MeasureBox = () => Promise<{ y: number; height: number } | null>

/**
 * Tells a page that scrolls itself how much of it the keyboard covers, so that the last line can scroll above it. The
 * box is measured, because the window does not become smaller for the keyboard, and an editor can end above it.
 */
export function useKeyboardInset(
    post: PostEditorMessage,
    measure: MeasureBox,
    isEnabled: boolean
): void {
    useEffect(() => {
        if (!isEnabled) return
        let last = 0
        let events = 0

        const tell = (bottom: number) => {
            // Only what the page got: the next event sends the others again
            if (bottom !== last && post(makeMessage('app', APP_KEYBOARD_INSET, { bottom }))) {
                last = bottom
            }
        }
        const show = async ({ endCoordinates }: KeyboardEvent) => {
            const event = ++events
            const box = await measure()
            if (event !== events || !box) return
            const overlap = keyboardOverlap(box, endCoordinates.screenY)
            tell(overlap > 0 ? overlap + GAP_PX : 0)
        }
        const hide = () => {
            events += 1
            tell(0)
        }

        const isIos = Platform.OS === 'ios'
        const subscriptions = [
            Keyboard.addListener('keyboardDidShow', show),
            Keyboard.addListener(isIos ? 'keyboardWillHide' : 'keyboardDidHide', hide),
        ]
        return () => {
            events += 1
            for (const subscription of subscriptions) subscription.remove()
        }
    }, [post, measure, isEnabled])
}
