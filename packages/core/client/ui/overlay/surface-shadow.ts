import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Platform, type ViewStyle } from 'react-native'

/** The shadow of a popover or a submenu. `elevation` is for Android, where it also sets what is on top. */
export function useSurfaceShadow(elevation: number): ViewStyle {
    const color = useThemeColor('shadow')
    if (Platform.OS === 'web') return { boxShadow: `0 4px 16px ${color}` }
    return {
        elevation,
        shadowColor: color,
        shadowOffset: { width: 0, height: 4 },
        // The color has the opacity
        shadowOpacity: 1,
        shadowRadius: 12,
    }
}
