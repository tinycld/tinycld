import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import { useResolvedTheme } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { Stack } from 'one'

export function PageStack() {
    const resolved = useResolvedTheme(useThemeStore(s => s.preference))
    return (
        <Stack
            screenOptions={{
                // Each page has its own header
                headerShown: false,
                // With no value, iOS keeps the old color of the status bar when the user chooses another theme
                statusBarStyle: resolved === 'dark' ? 'light' : 'dark',
            }}
        />
    )
}
