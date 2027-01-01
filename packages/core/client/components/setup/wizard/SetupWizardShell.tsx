import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { StepList } from '@tinycld/core/client/internal/components/setup/StepList'
import {
    SETUP_BACK_TEST_ID,
    SETUP_CONTINUE_TEST_ID,
    SETUP_SKIP_TEST_ID,
    setupStepTestId,
} from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useSetupFooterStore } from '@tinycld/core/client/internal/lib/stores/setup-footer-store'
import type { WizardSummary } from '@tinycld/core/client/lib/setup/types'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface SetupWizardShellProps {
    summary: WizardSummary
    /** Null on a page that is no step, such as the end. */
    currentStepId: string | null
    /** Null when the page has no Skip. */
    onSkip: (() => void) | null
    /** Opens another step from the list. */
    onOpenStep?: (id: string) => void
    /** A press is on its way to the server: Skip and Continue then take no second one. */
    isBusy?: boolean
    children: ReactNode
}

const PAGE_CLASS = {
    // On a phone, the card is the page
    phone: 'grow bg-background',
    wide: 'grow items-center justify-center px-6 py-10',
}
const CARD_CLASS = {
    phone: 'grow gap-6 px-5 py-6',
    wide: 'w-full max-w-[640px] gap-6 rounded-2xl border border-border bg-background px-10 py-8 shadow-lg',
}

/**
 * The frame of each page of the setup: the list of the steps, the step, and the footer with Skip, Back and Continue. A step
 * puts its buttons in the footer with `SetupContinueButton` and `SetupBackButton`. The footer is at the end of the page
 * and scrolls with it, so an open keyboard does not cover it for good.
 */
export function SetupWizardShell(props: SetupWizardShellProps) {
    const { summary, currentStepId, onSkip, onOpenStep, isBusy = false, children } = props
    const size = useBreakpoint() === 'mobile' ? 'phone' : 'wide'
    return (
        <KeyboardScrollView
            className="flex-1 bg-surface-secondary"
            contentContainerClassName={PAGE_CLASS[size]}
        >
            <View
                testID={currentStepId === null ? undefined : setupStepTestId(currentStepId)}
                className={CARD_CLASS[size]}
            >
                <View className="gap-2 border-b border-border pb-3">
                    <Position summary={summary} currentStepId={currentStepId} />
                    <StepList summary={summary} currentStepId={currentStepId} onOpen={onOpenStep} />
                </View>
                <View>{children}</View>
                <Footer onSkip={onSkip} isBusy={isBusy} />
            </View>
        </KeyboardScrollView>
    )
}

function Position({
    summary,
    currentStepId,
}: Pick<SetupWizardShellProps, 'summary' | 'currentStepId'>) {
    const place = summary.steps.findIndex(({ id }) => id === currentStepId) + 1
    const text = place > 0 ? `Setup: step ${place} of ${summary.total}` : 'Setup'
    return <Text className="text-sm font-semibold text-muted-foreground">{text}</Text>
}

interface FooterProps {
    onSkip: (() => void) | null
    isBusy: boolean
}

function Footer({ onSkip, isBusy }: FooterProps) {
    const hasAction = useSetupFooterStore(s => s.action !== null || s.back !== null)
    if (onSkip === null && !hasAction) return null
    return (
        <View className="flex-row flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <SkipButton onPress={onSkip} isBusy={isBusy} />
            <View className="ml-auto flex-row items-center gap-3">
                <BackButton />
                <ContinueButton isBusy={isBusy} />
            </View>
        </View>
    )
}

function SkipButton({ onPress, isBusy }: { onPress: (() => void) | null; isBusy: boolean }) {
    if (onPress === null) return null
    return (
        <ServerActionButton
            testID={SETUP_SKIP_TEST_ID}
            variant="link"
            className="min-h-11 px-0"
            onPress={onPress}
            isDisabled={isBusy}
        >
            <ButtonText className="text-muted-foreground">Skip this step</ButtonText>
        </ServerActionButton>
    )
}

function BackButton() {
    const back = useSetupFooterStore(s => s.back)
    if (back === null) return null
    return (
        <Button
            testID={SETUP_BACK_TEST_ID}
            size="lg"
            variant="outline"
            className="min-h-11"
            onPress={back.onPress}
        >
            <ButtonText>Back</ButtonText>
        </Button>
    )
}

function ContinueButton({ isBusy }: { isBusy: boolean }) {
    const action = useSetupFooterStore(s => s.action)
    if (action === null) return null
    const ActionButton = action.requiresServer ? ServerActionButton : Button
    return (
        <ActionButton
            testID={SETUP_CONTINUE_TEST_ID}
            size="lg"
            className="min-h-11"
            onPress={action.onPress}
            isDisabled={action.isDisabled || isBusy}
        >
            <ButtonText>{action.label}</ButtonText>
        </ActionButton>
    )
}
