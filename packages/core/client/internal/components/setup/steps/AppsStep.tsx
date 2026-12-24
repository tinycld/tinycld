import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { TermsDialog } from '@tinycld/core/client/internal/components/package-terms/TermsDialog'
import { AppList, type TermsBlock } from '@tinycld/core/client/internal/components/settings/AppList'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useTermsReview } from '@tinycld/core/client/internal/lib/terms/use-terms-review'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { View } from 'react-native'

/** Only the owner can hide an app or accept terms. With no app there is nothing to choose. */
export function useIsStepVisible(): boolean | undefined {
    const appCount = useSortedPackages().length
    const { isOwner, isReady, isError } = useCurrentRole()
    if (appCount === 0 || isError) return false
    return isReady ? isOwner : undefined
}

export default function AppsStep({ next }: SetupStepProps) {
    return (
        <View>
            <StepHeading
                title="Choose your apps"
                lead="These apps come with your server. Clear an app to hide it from each person. An app with terms opens when you agree to them. You can change this at any time in Settings → Apps."
                helpTopic="core:hiding-apps"
            />
            <Choices />
            <SetupContinueButton onPress={next} />
        </View>
    )
}

function Choices() {
    const { setHidden } = useHiddenApps()
    // The owner pressed the card to get the app, so a hidden one shows too
    const terms = useTermsReview({ onAccepted: name => setHidden(name, false) })
    if (!terms.isReady) {
        return (
            <LoadingOrFailure
                testID="setup-apps-failure"
                what="page"
                isError={terms.isError}
                onRetry={terms.retry}
            />
        )
    }
    const blocked = new Map<string, TermsBlock>([
        ...terms.entries
            .filter(entry => entry.state === 'pending')
            .map(entry => [entry.package, 'pending'] as const),
        ...terms.unreadable.map(app => [app.package, 'unreadable'] as const),
    ])
    return (
        <>
            {/* The list has the padding of a settings page, and here its cards start where the title starts */}
            <View className="-m-4">
                <AppList blocked={blocked} onOpenTerms={terms.open} />
            </View>
            <TermsDialog {...terms.dialog} />
        </>
    )
}
