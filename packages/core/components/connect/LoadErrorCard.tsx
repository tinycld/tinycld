import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { TextLink } from '@tinycld/core/components/connect/TextLink'
import { Button, ButtonText } from '@tinycld/core/ui/button'
import { router } from 'one'
import { View } from 'react-native'

interface LoadErrorCardProps {
    title: string
    message: string
    onRetry: () => void
}

/** For a page of a link that could not ask the server. The link can still be good, so the user can try again. */
export function LoadErrorCard({ title, message, onRetry }: LoadErrorCardProps) {
    return (
        <PreAuthCard testID="link-error" title={title}>
            <FormMessage text={message} />
            <Button size="lg" className="w-full" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
            <View className="mt-5 items-center">
                <TextLink label="Close" onPress={() => router.replace('/')} />
            </View>
        </PreAuthCard>
    )
}
