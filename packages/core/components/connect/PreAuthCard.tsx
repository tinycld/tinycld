import { PreAuthScreen } from '@tinycld/core/components/connect/PreAuthScreen'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface PreAuthCardProps {
    title: string
    description?: string
    testID?: string
    children?: ReactNode
}

/** One card in the middle of the screen: the sign-in and each step around it. */
export function PreAuthCard({ title, description, testID, children }: PreAuthCardProps) {
    return (
        <PreAuthScreen gutter={16}>
            <View className="flex-1 items-center justify-center">
                <View
                    testID={testID}
                    className="w-full max-w-[400px] rounded-2xl border border-border bg-background p-6 shadow-lg"
                >
                    <Text className="mb-1 text-[22px] font-bold text-foreground">{title}</Text>
                    <Description text={description} />
                    {children}
                </View>
            </View>
        </PreAuthScreen>
    )
}

function Description({ text }: { text?: string }) {
    if (!text) return null
    return <Text className="mb-5 text-sm text-muted-foreground">{text}</Text>
}
