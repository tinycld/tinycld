import { useEffect } from 'react'
import { AccessibilityInfo, Keyboard, View } from 'react-native'
import type { LockedRegionProps } from './locked-region-types'

/** While locked, nothing inside takes a press, and no keyboard stays open to type into a field. */
export function LockedRegion({ isLocked, announcement, children }: LockedRegionProps) {
    useEffect(() => {
        if (!isLocked) return
        Keyboard.dismiss()
        AccessibilityInfo.announceForAccessibility(announcement)
    }, [isLocked, announcement])
    return (
        <View
            pointerEvents={isLocked ? 'none' : 'auto'}
            accessibilityElementsHidden={isLocked}
            importantForAccessibility={isLocked ? 'no-hide-descendants' : 'auto'}
            className={isLocked ? 'opacity-60' : ''}
        >
            {children}
        </View>
    )
}
