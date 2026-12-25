import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { ScreenHeader } from '@tinycld/core/client/components/ScreenHeader'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { ChevronLeft } from 'lucide-react-native'
import type { Href } from 'one'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'

interface BackProps {
    testID: string
    label: string
    /** The first page of the area, for a page that a link opened. */
    href: Href
}

interface AreaPageProps {
    /** The name of the area, such as `Settings`. */
    area: string
    /** The name of the page. The first page of the area has none, and no way back. */
    title?: string
    back: BackProps
    /** Beside the title. */
    action?: ReactNode
    children: ReactNode
}

/** The header of a page of the app itself: of the settings and of the help. */
export function AreaPage({ area, title, back, action, children }: AreaPageProps) {
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle pkg={area} title={title} />
            <ScreenHeader>
                <View className="h-14 flex-row items-center gap-1 px-4">
                    <BackButton isVisible={title !== undefined} {...back} />
                    <PageHeading
                        numberOfLines={1}
                        className="shrink text-lg font-semibold text-foreground"
                    >
                        {title ?? area}
                    </PageHeading>
                    {action}
                </View>
            </ScreenHeader>
            {children}
        </View>
    )
}

function BackButton({ isVisible, testID, label, href }: BackProps & { isVisible: boolean }) {
    const color = useThemeColor('foreground')
    const goBack = useNavigateBack(() => href)
    if (!isVisible) return null
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={goBack}
            hitSlop={8}
            className="-ml-2 p-2"
        >
            <ChevronLeft size={22} color={color} />
        </Pressable>
    )
}
