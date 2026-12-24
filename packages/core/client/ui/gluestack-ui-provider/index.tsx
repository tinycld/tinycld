import { OverlayProvider } from '@gluestack-ui/core/overlay/creator'
import { ToastProvider } from '@gluestack-ui/core/toast/creator'
import { type ColorThemeSlug, findColorTheme } from '@tinycld/core/client/internal/lib/color-themes'
import type { ThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { OverlayProvider as SurfaceOverlayProvider } from '@tinycld/core/client/ui/overlay'
import { useKeyboardAfterWindow } from '@tinycld/core/client/ui/overlay/keyboard-after-window'
import { type ReactNode, useEffect } from 'react'
import { View } from 'react-native'
import { Uniwind } from 'uniwind'

interface GluestackUIProviderProps {
    mode: ThemePreference
    colorTheme: ColorThemeSlug
    children?: ReactNode
}

export function GluestackUIProvider({ mode, colorTheme, children }: GluestackUIProviderProps) {
    // Not the resolved mode: it would also become the scheme that the device reports, and the app could not follow the
    // device again
    useEffect(() => {
        Uniwind.setTheme(mode)
    }, [mode])

    // Both modes, because the device can change its own while the app runs
    useEffect(() => {
        const { light, dark } = findColorTheme(colorTheme)
        Uniwind.updateCSSVariables('light', light)
        Uniwind.updateCSSVariables('dark', dark)
    }, [colorTheme])

    const keyboardAfterWindow = useKeyboardAfterWindow()

    // Our own overlay host (dialogs, sheets, popovers, menus) wraps gluestack's, which now serves only its toasts and
    // drawers. OUTSIDE it, not inside: gluestack renders a drawer's content as a sibling of its own children, so a menu
    // opened from a drawer must find our provider above that level. Our root host also renders after gluestack's portal
    // items, so it paints above them. See docs/overlays.md.
    return (
        <View className="flex-1" {...keyboardAfterWindow}>
            <SurfaceOverlayProvider>
                <OverlayProvider>
                    <ToastProvider>{children}</ToastProvider>
                </OverlayProvider>
            </SurfaceOverlayProvider>
        </View>
    )
}
