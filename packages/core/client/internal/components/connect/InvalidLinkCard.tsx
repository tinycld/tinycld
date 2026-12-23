import { ContinueButton } from '@tinycld/core/client/internal/components/connect/ContinueButton'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'

/** For a page that only a link opens, when the link has no token or one that the server does not take. */
export function InvalidLinkCard({ help }: { help: string }) {
    return (
        <PreAuthCard testID="invalid-link" title="This link is no longer valid" description={help}>
            <ContinueButton />
        </PreAuthCard>
    )
}
