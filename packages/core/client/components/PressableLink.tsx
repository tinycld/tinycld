import { addressOf } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'
import {
    type GestureResponderEvent,
    Platform,
    Pressable,
    type PressableProps,
    type ViewStyle,
} from 'react-native'

interface PressableLinkProps extends Omit<PressableProps, 'onPress' | 'role' | 'style'> {
    href: Href
    style?: ViewStyle
}

/** True for a click that the browser must handle itself: it opens a new tab or a new window. */
function isForBrowser(event: GestureResponderEvent): boolean {
    if (Platform.OS !== 'web') return false
    const { metaKey, ctrlKey, shiftKey } = event as unknown as MouseEvent
    return metaKey || ctrlKey || shiftKey
}

/**
 * A `Pressable` that opens a page with `openPage`: a real link on web. Use it for each link, in place of the `Link` of One,
 * which can take the user away from a page that they chose later.
 */
export function PressableLink({ href, ...rest }: PressableLinkProps) {
    const open = (event: GestureResponderEvent) => {
        if (isForBrowser(event)) return
        event.preventDefault()
        openPage(href)
    }
    // React Native Web makes an `a` of it. The types of React Native do not have the property.
    const webProps = Platform.OS === 'web' ? { href: addressOf(href) } : null
    return <Pressable {...rest} {...webProps} accessibilityRole="link" onPress={open} />
}
