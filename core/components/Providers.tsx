import '@tinycld/core/lib/crypto-polyfill'
import '@tinycld/core/file-viewer/register-default-previews'
import { QueryClientProvider } from '@tanstack/react-query'
import { ConnectionIndicator } from '@tinycld/core/components/ConnectionIndicator'
import { CoreShortcuts } from '@tinycld/core/components/CoreShortcuts'
import { NavigationThemeProvider } from '@tinycld/core/components/NavigationThemeProvider'
import { ToastRenderer } from '@tinycld/core/components/Toast'
import { AuthProvider } from '@tinycld/core/lib/auth'
import { PBTSDBProvider, queryClient } from '@tinycld/core/lib/pocketbase'
import { ShortcutHelp, ShortcutsProvider } from '@tinycld/core/lib/shortcuts'
import { useColorTheme } from '@tinycld/core/lib/use-color-theme'
import { useConnectivityDetector } from '@tinycld/core/lib/use-connectivity-detector'
import { useReloadOnResume } from '@tinycld/core/lib/use-reload-on-resume'
import { useThemePreference } from '@tinycld/core/lib/use-theme-preference'
import { GluestackUIProvider } from '@tinycld/core/ui/gluestack-ui-provider'
import type { ReactNode } from 'react'
import { DraxProvider } from 'react-native-drax'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'

function ThemeAwareGluestackProvider({ children }: { children: ReactNode }) {
    const { preference } = useThemePreference()
    const { colorTheme } = useColorTheme()
    useConnectivityDetector()
    useReloadOnResume()
    return (
        <GluestackUIProvider mode={preference} colorTheme={colorTheme}>
            <NavigationThemeProvider>
                {/* Inside every app provider: Drax draws the dragged copy of an
                    item in a layer of its own provider, so above them the copy
                    had no overlay host, theme or data (a board card's reaction
                    picker threw on a native drag). */}
                <DraxProvider style={{ flex: 1 }}>{children}</DraxProvider>
            </NavigationThemeProvider>
            <ToastRenderer />
            <ConnectionIndicator />
            <ShortcutHelp />
            <CoreShortcuts />
        </GluestackUIProvider>
    )
}

export function Providers({ children }: { children: ReactNode }) {
    return (
        <GestureHandlerRootView className="flex-1">
            <SafeAreaProvider>
                <QueryClientProvider client={queryClient}>
                    <PBTSDBProvider>
                        <AuthProvider>
                            <ShortcutsProvider>
                                <ThemeAwareGluestackProvider>
                                    {children}
                                </ThemeAwareGluestackProvider>
                            </ShortcutsProvider>
                        </AuthProvider>
                    </PBTSDBProvider>
                </QueryClientProvider>
            </SafeAreaProvider>
        </GestureHandlerRootView>
    )
}
