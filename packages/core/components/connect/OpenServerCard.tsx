import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { forgetLinkToken } from '@tinycld/core/lib/link-token'
import { hostOf } from '@tinycld/core/lib/server-origin'
import { Button, ButtonText } from '@tinycld/core/ui/button'
import { router } from 'one'
import { View } from 'react-native'

interface OpenServerCardProps {
    origin: string
    /** The current server. Null when the app has none. */
    current: string | null
    onOpen: () => void
}

function cancel(): void {
    forgetLinkToken()
    router.replace('/')
}

const ADVICE = 'A link wants to open this server. Open it only if you know it.'

/** Before a link takes the app to another server. Nothing went to that server yet. */
export function OpenServerCard({ origin, current, onOpen }: OpenServerCardProps) {
    const host = hostOf(origin)
    const now = current === null ? '' : ` You are on ${hostOf(current)} now.`
    return (
        <PreAuthCard
            testID="open-server"
            title="Open another server?"
            host={host}
            description={`${ADVICE}${now}`}
        >
            <View className="gap-3">
                <Button testID="open-server-confirm" size="lg" className="w-full" onPress={onOpen}>
                    <ButtonText numberOfLines={1}>{`Open ${host}`}</ButtonText>
                </Button>
                <Button
                    testID="open-server-cancel"
                    size="lg"
                    variant="outline"
                    className="w-full"
                    onPress={cancel}
                >
                    <ButtonText>Cancel</ButtonText>
                </Button>
            </View>
        </PreAuthCard>
    )
}
