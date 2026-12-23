import { type Href, Link, router } from 'one'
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
 * A `Pressable` that opens a page: a real link on web. Use it for a link that is more than text.
 *
 * Do not use `<Link asChild>` around a `Pressable`. It gives the `Pressable` an `onClick`, which React Native Web does not
 * call, so the browser follows the address and loads the whole app again.
 */
export function PressableLink({ href, ...rest }: PressableLinkProps) {
    const open = (event: GestureResponderEvent) => {
        if (isForBrowser(event)) return
        event.preventDefault()
        router.push(href)
    }
    // React Native Web makes an `a` of it. The types of React Native do not have the property.
    const webProps = Platform.OS === 'web' ? { href: Link.resolveHref(href) } : null
    return <Pressable {...rest} {...webProps} accessibilityRole="link" onPress={open} />
}
