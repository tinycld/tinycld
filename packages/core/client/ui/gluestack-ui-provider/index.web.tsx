'use client'
import { OverlayProvider } from '@gluestack-ui/core/overlay/creator'
import { ToastProvider } from '@gluestack-ui/core/toast/creator'
import {
    type ColorThemeSlug,
    colorThemeClass,
} from '@tinycld/core/client/internal/lib/color-themes'
import {
    type ResolvedTheme,
    type ThemePreference,
    useResolvedTheme,
} from '@tinycld/core/client/internal/lib/use-theme-preference'
import { OverlayProvider as SurfaceOverlayProvider } from '@tinycld/core/client/ui/overlay'
import { type ReactNode, useLayoutEffect } from 'react'
import { Uniwind } from 'uniwind'

interface GluestackUIProviderProps {
    mode: ThemePreference
    colorTheme: ColorThemeSlug
    children?: ReactNode
}

/** The rules of `global.css` for the modes and the color themes hang on these classes. */
function applyTheme(theme: ResolvedTheme, colorTheme: ColorThemeSlug): void {
    const { classList, style } = document.documentElement
    classList.remove(theme === 'light' ? 'dark' : 'light')
    for (const name of [...classList]) {
        if (name.startsWith('theme-')) classList.remove(name)
    }
    classList.add(theme)
    const colorClass = colorThemeClass(colorTheme)
    if (colorClass) classList.add(colorClass)
    // For the scrollbars and the controls of the browser
    style.colorScheme = theme
}

export function GluestackUIProvider({ mode, colorTheme, children }: GluestackUIProviderProps) {
    const theme = useResolvedTheme(mode)

    // Before the browser paints, so no frame has the colors of another theme
    useLayoutEffect(() => {
        applyTheme(theme, colorTheme)
        Uniwind.setTheme(theme)
        // The classes are ours, so uniwind cannot see a change of the color theme, and a mounted `useThemeColor` would
        // keep the old color. An update of no variable makes uniwind tell its listeners to read the values again.
        Uniwind.updateCSSVariables(theme, {})
    }, [theme, colorTheme])

    // Our own overlay host (dialogs, sheets, popovers, menus) wraps gluestack's, which now serves only its toasts and
    // drawers. OUTSIDE it, not inside: gluestack renders a drawer's content as a sibling of its own children, so a menu
    // opened from a drawer must find our provider above that level. Our root host also renders after gluestack's portal
    // items, so it paints above them. See docs/overlays.md.
    return (
        <SurfaceOverlayProvider>
            <OverlayProvider>
                <ToastProvider>{children}</ToastProvider>
            </OverlayProvider>
        </SurfaceOverlayProvider>
    )
}
