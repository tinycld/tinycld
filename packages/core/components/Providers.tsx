import { NavigationThemeProvider } from '@tinycld/core/components/NavigationThemeProvider'
import { ThemedStatusBar } from '@tinycld/core/components/ThemedStatusBar'
import { PublicDataProvider } from '@tinycld/core/lib/data-context'
import { ShortcutsProvider } from '@tinycld/core/lib/shortcuts'
import { useThemeStore } from '@tinycld/core/lib/stores/theme-store'
import { useResolvedTheme } from '@tinycld/core/lib/use-theme-preference'
import { GluestackUIProvider } from '@tinycld/core/ui/gluestack-ui-provider'
import type { ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import { DraxProvider } from 'react-native-drax'
import { GestureHandlerRootView } from 'react-native-gesture-handler'

/**
 * What each page needs, also a public one. The root layout has it one time. The records of the user are not here: they
 * come from `DataProvider`, below the sign-in.
 */
export function Providers({ children }: { children: ReactNode }) {
    const preference = useThemeStore(s => s.preference)
    const colorTheme = useThemeStore(s => s.colorTheme)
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
                            <DraxProvider style={styles.fill}>{children}</DraxProvider>
                        </NavigationThemeProvider>
                    </GluestackUIProvider>
                </ShortcutsProvider>
            </PublicDataProvider>
        </GestureHandlerRootView>
    )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
