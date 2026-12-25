import { NavigationThemeProvider } from '@tinycld/core/client/internal/components/NavigationThemeProvider'
import { ThemedStatusBar } from '@tinycld/core/client/internal/components/ThemedStatusBar'
import { DEFAULT_COLOR_THEME } from '@tinycld/core/client/internal/lib/color-themes'
import {
    EditorFocusInput,
    EditorPages,
} from '@tinycld/core/client/internal/lib/editor/native-host/EditorPages'
import { EditorSingletonProvider } from '@tinycld/core/client/internal/lib/editor/warm/editor-singleton'
import { usePageThemeStore } from '@tinycld/core/client/internal/lib/stores/page-theme-store'
import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import { useResolvedTheme } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { PublicDataProvider } from '@tinycld/core/client/lib/data-context'
import { ShortcutsProvider } from '@tinycld/core/client/lib/shortcuts'
import { GluestackUIProvider } from '@tinycld/core/client/ui/gluestack-ui-provider'
import type { ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import { DraxProvider } from 'react-native-drax'
import { GestureHandlerRootView } from 'react-native-gesture-handler'

/**
 * What each page needs, also a public one. The root layout has it one time. The records of the user are not here: they
 * come from `DataProvider`, below the sign-in.
 */
export function Providers({ children }: { children: ReactNode }) {
    const pageTheme = usePageThemeStore(s => s.theme)
    const userTheme = useThemeStore(s => s.preference)
    const userColors = useThemeStore(s => s.colorTheme)
    const preference = pageTheme ?? userTheme
    const colorTheme = pageTheme ? DEFAULT_COLOR_THEME : userColors
    const resolved = useResolvedTheme(preference)
    return (
        <GestureHandlerRootView style={styles.fill}>
            <ThemedStatusBar resolved={resolved} />
            <PublicDataProvider>
                <ShortcutsProvider>
                    <GluestackUIProvider mode={preference} colorTheme={colorTheme}>
                        <NavigationThemeProvider resolved={resolved}>
                            {/* Inside all others: Drax draws the dragged copy of an item in a layer of its own provider,
                                and that copy needs the overlay host and the theme */}
                            <DraxProvider style={styles.fill}>
                                {/* Before all other inputs: when an editor leaves its place after a touch, Android gives
                                    the focus to the first one that can take it */}
                                <EditorFocusInput />
                                {/* Above the routes, so that the editor stays when the user goes to another section */}
                                <EditorSingletonProvider>{children}</EditorSingletonProvider>
                                <EditorPages />
                            </DraxProvider>
                        </NavigationThemeProvider>
                    </GluestackUIProvider>
                </ShortcutsProvider>
            </PublicDataProvider>
        </GestureHandlerRootView>
    )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
