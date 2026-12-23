import type { ResolvedTheme } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { Platform, StatusBar } from 'react-native'

/**
 * Android keeps the icons of the status bar in the theme of the device when the user chose another one. On iOS
 * this component does nothing but give a warning: there `PageStack` sets the style.
 */
export function ThemedStatusBar({ resolved }: { resolved: ResolvedTheme }) {
    if (Platform.OS !== 'android') return null
    return <StatusBar barStyle={resolved === 'dark' ? 'light-content' : 'dark-content'} />
}
