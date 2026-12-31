import { holdLayerFocus } from '@tinycld/core/client/ui/overlay/focus-holder'
import { onFrontLayerChange } from '@tinycld/core/client/ui/overlay/front-layer'
import { Keyboard, Platform } from 'react-native'

/**
 * Moves the focus when the control that had it is gone from the front layer. On native the keyboard closes and the sheet
 * moves, so the cursor of the screen reader comes after that. The layer takes the focus first, or Android gives it to a
 * text of the layer. Web moves it at once.
 *
 * When another layer comes in front before the end, that one has the focus, and nothing moves, also not after its close.
 * Gives the function that cancels the move: without it, a keyboard that closes much later would take the user away.
 */
export function afterKeyboard(move: (isStillWanted?: () => boolean) => void): () => void {
    if (Platform.OS === 'web') {
        move()
        return () => {}
    }
    let isWanted = true
    const land = () => {
        hides.remove()
        if (!isWanted) return
        holdLayerFocus()
        requestAnimationFrame(() => {
            if (!isWanted) return
            // The move asks just before it moves: that ends the watch
            move(() => {
                stopWatch()
                return isWanted
            })
        })
    }
    const hides = Keyboard.addListener('keyboardDidHide', land)
    const stopWatch = onFrontLayerChange(() => cancel())
    const cancel = () => {
        isWanted = false
        hides.remove()
        stopWatch()
    }
    if (!Keyboard.isVisible()) requestAnimationFrame(land)
    Keyboard.dismiss()
    return cancel
}
