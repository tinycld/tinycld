import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useRef } from 'react'
import { Platform, type TextInstance, type ViewInstance } from 'react-native'

/**
 * The focus after a change in a box, when the control that had it is gone. Web gives it to the box, which has a name.
 * Android makes a box with a name one stop of TalkBack, which then skips its texts and headings, and gives no cursor to
 * a box without a name. So on native the box has no name, and a text in it gets the cursor.
 */
export function useBoxFocus(name: string) {
    const box = useRef<ViewInstance>(null)
    const textRef = useRef<TextInstance>(null)
    const isWeb = Platform.OS === 'web'
    /** `isStillWanted` is that of `moveFocus`. */
    const focus = (isStillWanted?: () => boolean) => {
        const target = isWeb ? box.current : textRef.current
        if (target) moveFocus(target, isStillWanted)
    }
    const boxProps = isWeb
        ? { ref: box, tabIndex: -1 as const, accessibilityLabel: name }
        : { ref: box }
    return { boxProps, textRef, focus }
}
