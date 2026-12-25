import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PreAuthScreen } from '@tinycld/core/client/internal/components/connect/PreAuthScreen'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface PreAuthCardProps {
    title: string
    /**
     * The server of the card, on its own line above all else. Use it on a card that also shows a text of a server: such
     * a text can then not take the place of this line.
     */
    host?: string
    description?: string
    testID?: string
    children?: ReactNode
}

/** One card in the middle of the screen: the sign-in and each step around it. */
export function PreAuthCard({ title, host, description, testID, children }: PreAuthCardProps) {
    return (
        <PreAuthScreen gutter={16}>
            <View className="flex-1 items-center justify-center">
                <View
                    testID={testID}
                    className="w-full max-w-[400px] rounded-2xl border border-border bg-background p-6 shadow-lg"
                >
                    <PageHeading className="mb-1 text-[22px] font-bold text-foreground">
                        {title}
                    </PageHeading>
                    <Host name={host} />
                    <Description text={description} />
                    {children}
                </View>
            </View>
        </PreAuthScreen>
    )
}

// It wraps and is never cut: the end of a long name tells whose server it is
function Host({ name }: { name?: string }) {
    if (!name) return null
    return (
        <Text testID="server-host" className="mb-2 text-base font-semibold text-foreground">
            {name}
        </Text>
    )
}

function Description({ text }: { text?: string }) {
    if (!text) return null
    return <Text className="mb-5 text-sm text-muted-foreground">{text}</Text>
}
