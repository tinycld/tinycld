import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { ScreenHeader } from '@tinycld/core/client/components/ScreenHeader'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { ChevronLeft } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

interface SettingsPageProps {
    /** The name of the screen. The settings page itself has none. */
    title?: string
    children: ReactNode
}

/** The header of a settings page. A screen below the settings page has a way back to it. */
export function SettingsPage({ title, children }: SettingsPageProps) {
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle pkg="Settings" title={title} />
            <ScreenHeader>
                <View className="h-14 flex-row items-center gap-1 px-4">
                    <BackButton isVisible={title !== undefined} />
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        className="shrink text-lg font-semibold text-foreground"
                    >
                        {title ?? 'Settings'}
                    </Text>
                </View>
            </ScreenHeader>
            {children}
        </View>
    )
}

function BackButton({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('foreground')
    const goBack = useNavigateBack(() => appHref('settings'))
    if (!isVisible) return null
    return (
        <Pressable
            testID="settings-back"
            accessibilityRole="button"
            accessibilityLabel="Back to the settings"
            onPress={goBack}
            hitSlop={8}
            className="-ml-2 p-2"
        >
            <ChevronLeft size={22} color={color} />
        </Pressable>
    )
}
