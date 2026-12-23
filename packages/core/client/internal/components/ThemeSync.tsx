import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import { useColorTheme } from '@tinycld/core/client/internal/lib/use-color-theme'
import { useThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { useEffect } from 'react'

/** Copies the theme that the signed-in user chose to `useThemeStore`, for the providers above `DataProvider`. */
export function ThemeSync() {
    const { preference, isReady: isPreferenceReady } = useThemePreference()
    const { colorTheme, isReady: isColorReady } = useColorTheme()
    const isReady = isPreferenceReady && isColorReady

    useEffect(() => {
        // Until then the values are defaults, and the store has the last choice of this user
        if (isReady) useThemeStore.setState({ preference, colorTheme })
    }, [isReady, preference, colorTheme])
    return null
}
