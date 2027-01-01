import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import { useResolvedTheme } from '@tinycld/core/client/internal/lib/use-theme-preference'

/** For each native stack of the app. */
export function useStackScreenOptions() {
    const resolved = useResolvedTheme(useThemeStore(s => s.preference))
    return {
        // Each page has its own header
        headerShown: false,
        // With no value, iOS keeps the old color of the status bar when the user chooses another theme
        statusBarStyle: resolved === 'dark' ? ('light' as const) : ('dark' as const),
    }
}
