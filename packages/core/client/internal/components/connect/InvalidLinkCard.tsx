import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { router } from 'one'

/** For a page that only a link opens, when the link has no token or one that the server does not take. */
export function InvalidLinkCard({ help }: { help: string }) {
    return (
        <PreAuthCard testID="invalid-link" title="This link is no longer valid" description={help}>
            <Button size="lg" className="w-full" onPress={() => router.replace('/')}>
                <ButtonText>Go to sign in</ButtonText>
            </Button>
        </PreAuthCard>
    )
}
