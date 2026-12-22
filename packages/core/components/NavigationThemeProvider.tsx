import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import type { ResolvedTheme } from '@tinycld/core/lib/use-theme-preference'
import type { ReactNode } from 'react'

interface NavigationThemeProviderProps {
    /** `useThemePreference().resolved`, or `useResolvedTheme('system')` before the sign-in. */
    resolved: ResolvedTheme
    children: ReactNode
}

/**
 * Gives the navigators our colors. They paint each scene with the background of their theme, and the one of
 * `DefaultTheme` is a light grey that shows through each scene with no background of its own, also in dark mode.
 */
export function NavigationThemeProvider({ resolved, children }: NavigationThemeProviderProps) {
    const background = useThemeColor('background')
    const card = useThemeColor('surface-secondary')
    const text = useThemeColor('foreground')
    const border = useThemeColor('border')
    const primary = useThemeColor('primary')

    const base = resolved === 'dark' ? DarkTheme : DefaultTheme
    const theme = {
        ...base,
        colors: { ...base.colors, background, card, text, border, primary },
    }

    return <ThemeProvider value={theme}>{children}</ThemeProvider>
}
