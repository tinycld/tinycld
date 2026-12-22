import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { TextLink } from '@tinycld/core/components/connect/TextLink'
import { forgetLinkToken } from '@tinycld/core/lib/link-token'
import { Button, ButtonText } from '@tinycld/core/ui/button'
import { router } from 'one'
import { View } from 'react-native'

interface LoadErrorCardProps {
    title: string
    message: string
    /** Leave it out when another try cannot help. */
    onRetry?: () => void
}

function close(): void {
    forgetLinkToken()
    router.replace('/')
}

/** For a page of a link that did not open. */
export function LoadErrorCard({ title, message, onRetry }: LoadErrorCardProps) {
    return (
        <PreAuthCard testID="link-error" title={title}>
            <FormMessage text={message} />
            <RetryButton onPress={onRetry} />
            <View className="mt-5 items-center">
                <TextLink testID="link-error-close" label="Close" onPress={close} />
            </View>
        </PreAuthCard>
    )
}

function RetryButton({ onPress }: { onPress?: () => void }) {
    if (onPress === undefined) return null
    return (
        <Button size="lg" className="w-full" onPress={onPress}>
            <ButtonText>Try again</ButtonText>
        </Button>
    )
}
