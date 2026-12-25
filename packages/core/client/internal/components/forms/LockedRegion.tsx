import { useLayoutEffect, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'
import type { LockedRegionProps } from './locked-region-types'

/** While locked, nothing inside takes a press, a key or the focus. */
export function LockedRegion({ isLocked, announcement, children }: LockedRegionProps) {
    const ref = useRef<ViewInstance>(null)
    const held = useRef<HTMLElement | null>(null)
    // `inert` of the DOM: React Native Web has no prop for it
    useLayoutEffect(() => {
        const node = ref.current as unknown as HTMLElement | null
        if (!node) return
        if (isLocked) {
            const focused = document.activeElement as HTMLElement | null
            held.current = node.contains(focused) ? focused : null
        }
        node.inert = isLocked
        if (isLocked) return
        // `inert` took the focus to the page, from where a keyboard user starts again
        if (document.activeElement === document.body) held.current?.focus()
        held.current = null
    }, [isLocked])
    return (
        <>
            {/* Outside the locked part, which no screen reader reads, and always there, so that a new text is said */}
            <View role="status" aria-live="polite" className="absolute w-px h-px overflow-hidden">
                <Text>{isLocked ? announcement : ''}</Text>
            </View>
            <View ref={ref} className={isLocked ? 'opacity-60' : ''}>
                {children}
            </View>
        </>
    )
}
