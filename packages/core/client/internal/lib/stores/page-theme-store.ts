import type { ThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { create } from '@tinycld/core/client/lib/store'
import { useLayoutEffect } from 'react'

/**
 * The theme of a page that does not take the theme of the user of this device, such as the page of a form: its owner
 * sees what a visitor sees. Null on each other page. Not kept on the device.
 */
export const usePageThemeStore = create<{ theme: ThemePreference | null }>()(() => ({
    theme: null,
}))

/** While the caller shows: `theme` in place of that of the user, with the default colors. */
export function usePageTheme(theme: ThemePreference): void {
    // Before the browser paints, so no frame has the theme of the user
    useLayoutEffect(() => {
        usePageThemeStore.setState({ theme })
        return () => usePageThemeStore.setState({ theme: null })
    }, [theme])
}
