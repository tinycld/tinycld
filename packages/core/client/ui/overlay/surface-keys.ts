import { useEffect, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/**
 * Web: calls `onKeyDown` for a key in the surface. A DOM listener and not a prop: the `View` of React Native has no
 * `onKeyDown` in its types.
 */
export function useSurfaceKeys(
    surface: ViewInstance | null,
    onKeyDown: ((event: KeyboardEvent) => void) | undefined
) {
    const latest = useRef(onKeyDown)
    latest.current = onKeyDown
    useEffect(() => {
        if (Platform.OS !== 'web') return
        const node = surface as unknown as HTMLElement | null
        if (!node) return
        const handler = (event: KeyboardEvent) => latest.current?.(event)
        node.addEventListener('keydown', handler)
        return () => node.removeEventListener('keydown', handler)
    }, [surface])
}
