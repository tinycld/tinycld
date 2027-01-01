import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { TermsDialog } from '@tinycld/core/client/internal/components/package-terms/TermsDialog'
import { AppList, type TermsBlock } from '@tinycld/core/client/internal/components/settings/AppList'
import {
    LATE_MS,
    LoadingOrFailure,
} from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useUpdateSettings } from '@tinycld/core/client/internal/components/settings/updates/use-update-settings'
import {
    UpdatesQuestion,
    WHAT_THE_SETUP_UPDATES,
} from '@tinycld/core/client/internal/components/setup/steps/UpdatesQuestion'
import { useTermsReview } from '@tinycld/core/client/internal/lib/terms/use-terms-review'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { View } from 'react-native'

/**
 * Only the owner can hide an app, accept terms or turn automatic updates on. With no app, the step has only that last
 * question, so it shows when the owner can answer it.
 */
export function useIsStepVisible(): boolean | undefined {
    const appCount = useSortedPackages().length
    const { isOwner, isReady, isError } = useCurrentRole()
    const updates = useUpdateSettings({ isEnabled: isOwner && appCount === 0 })
    if (isError) return false
    if (!isReady) return undefined
    if (!isOwner) return false
    if (appCount > 0) return true
    if (updates.settings) return updates.settings.auto?.writable === true
    // A failed read must not let the setup wait with no end
    return updates.isError ? false : undefined
}

export default function AppsStep({ next }: SetupStepProps) {
    const hasApps = useSortedPackages().length > 0
    return (
        <View>
            <Heading hasApps={hasApps} />
            <AppChoices isVisible={hasApps} />
            <StepEnd hasApps={hasApps} next={next} />
        </View>
    )
}

function Heading({ hasApps }: { hasApps: boolean }) {
    if (!hasApps) {
        return (
            <StepHeading
                title="Automatic updates"
                lead={WHAT_THE_SETUP_UPDATES}
                helpTopic="core:automatic-updates"
            />
        )
    }
    return (
        <StepHeading
            title="Choose your apps"
            lead="These apps come with your server. Clear an app to hide it from each person. An app with terms opens when you agree to them. You can change this at any time in Settings → Apps."
            helpTopic="core:hiding-apps"
        />
    )
}

function AppChoices({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Choices />
}

/** The question about automatic updates when the owner can answer it, and the Continue of the step. */
function StepEnd({ hasApps, next }: { hasApps: boolean; next: () => void }) {
    const { settings, readAt, isError, retry } = useUpdateSettings()
    const isLate = useIsAfter(LATE_MS)
    if (settings?.auto?.writable) {
        return <UpdatesQuestion settings={settings} readAt={readAt} hasLead={hasApps} next={next} />
    }
    const isUnread = settings === undefined
    return (
        <>
            <QuestionPlace isVisible={isUnread} isError={isError} onRetry={retry} />
            {/* Continue must not pass a question that is still on its way */}
            <SetupContinueButton onPress={next} isDisabled={isUnread && !isError && !isLate} />
        </>
    )
}

/** In the place of the question until the settings are read. It shows the failure also when no answer comes. */
function QuestionPlace(props: { isVisible: boolean; isError: boolean; onRetry: () => void }) {
    const { isVisible, isError, onRetry } = props
    if (!isVisible) return null
    return (
        <LoadingOrFailure
            testID="setup-updates-failure"
            what="value"
            isError={isError}
            onRetry={onRetry}
        />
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
