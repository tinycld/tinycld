import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { SetupWizardShell } from '@tinycld/core/client/components/setup/wizard/SetupWizardShell'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import {
    LoadFailure,
    LoadingOrFailure,
} from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { DonePage } from '@tinycld/core/client/internal/components/setup/DonePage'
import { PageHeading } from '@tinycld/core/client/internal/components/setup/PageHeading'
import { StepProbes } from '@tinycld/core/client/internal/components/setup/StepProbes'
import {
    openSetupStep,
    type Setup,
    setupHref,
    useGoOn,
    useSetup,
    useSetupAction,
} from '@tinycld/core/client/internal/components/setup/use-setup'
import { WayOut } from '@tinycld/core/client/internal/components/workspace/ClosedApp'
import { reportRenderError } from '@tinycld/core/client/internal/lib/render-error'
import { paramToStepId, stepIdToParam } from '@tinycld/core/client/internal/lib/setup/registry'
import type { LoadedSetupStep } from '@tinycld/core/client/internal/lib/setup/use-setup-steps'
import {
    completeWizard,
    continueStep,
    type StepStatus,
    skipStep,
} from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import type { ErrorBoundaryProps, Href } from 'one'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'

/** How long the setup waits for the hooks of a step. After that it goes on without the step. */
const ANSWER_MS = 10_000

const APP = appHref('')

interface PageProps {
    /** The last part of the address. */
    param: string
}

/** The page at `/a/setup/<param>`: a step, `done` for the end, or `next`, which opens the first step that is not done. */
export function SetupStepScreen({ param }: PageProps) {
    const { isAdmin, isReady, isError, retry } = useCurrentRole()
    return (
        <>
            <DocumentTitle title="Set up" includeOrg={false} />
            {isAdmin ? (
                <SetupPages param={param} />
            ) : (
                <NotForUser
                    param={param}
                    isKnown={isReady && !isError}
                    isError={isError}
                    retry={retry}
                />
            )}
        </>
    )
}

interface NotForUserProps extends PageProps {
    isKnown: boolean
    isError: boolean
    retry: () => void
}

/** The rules let only an owner and an admin save the setup, so another user goes to the app. */
function NotForUser({ param, isKnown, isError, retry }: NotForUserProps) {
    if (isKnown) return <SendOn param={param} href={APP} />
    return <SetupFailure isError={isError} onRetry={retry} />
}

/** Until the setup is known. A failure has a way to the settings, where the user finds each value of the setup. */
function SetupFailure({ isError, onRetry }: { isError: boolean; onRetry: () => void }) {
    return (
        <View className="flex-1 items-center justify-center">
            <LoadingOrFailure
                testID="setup-failure"
                what="page"
                isError={isError}
                onRetry={onRetry}
                above={<PageHeading text="Set up" />}
                below={<WayOut label="Go to the settings" href={appHref('settings')} />}
            />
        </View>
    )
}

interface SendOnProps extends PageProps {
    href: Href | null
    testID?: string
}

/** Moves the user on. Null waits. */
function SendOn({ param, href, testID }: SendOnProps) {
    useLandingRedirect(`${APP}/setup/${param}`, href)
    return <LoadingState testID={testID} />
}

function SetupPages({ param }: PageProps) {
    const setup = useSetup()
    const { isReady, isError, retry } = setup
    if (!isReady) return <SetupFailure isError={isError} onRetry={retry} />
    return (
        <>
            <StepProbes steps={setup.steps.steps} />
            {/* The key gives each step its own state, such as a press on its way */}
            <SetupPage key={param} param={param} setup={setup} />
        </>
    )
}

interface SetupPageProps extends PageProps {
    setup: Setup
}

function SetupPage({ param, setup }: SetupPageProps) {
    // Only when the page opens: an end in another tab, or a new branding, must not take away what the user types here
    const [wasOver] = useState(setup.isOver)
    if (wasOver) return <SendOn param={param} href={APP} />
    if (param === 'next') return <NextPage setup={setup} />
    if (param === 'done') return <EndPage setup={setup} />
    return <StepPage param={param} setup={setup} />
}

function NextPage({ setup: { steps, summary, isOver } }: { setup: Setup }) {
    const isLate = useIsAfter(ANSWER_MS, steps.isReady)
    const isKnown = steps.isReady && (summary.isSettled || isLate)
    const { nextStepId } = summary
    const target = setupHref(nextStepId === null ? 'done' : stepIdToParam(nextStepId))
    const href = isOver ? APP : target
    // The wait for the files of the steps looks the same, and has a limit of its own
    const testID = steps.isReady ? 'setup-asks-steps' : undefined
    return <SendOn param="next" href={isKnown ? href : null} testID={testID} />
}

function EndPage({ setup }: { setup: Setup }) {
    const { steps, update, summary } = setup
    const { isOwner } = useCurrentRole()
    const { run, isBusy } = useSetupAction(update)
    // The setup is the work of the owner. An admin sees no step that is only for the owner, so an admin cannot end it.
    const openApp = () => {
        if (isOwner) void run(state => completeWizard(state, new Date().toISOString()))
        else openPage(APP)
    }
    // The save shows at once, and a refusal takes it back: the user goes when the server has it
    if (setup.isOver && !isBusy) return <SendOn param="done" href={APP} />
    return (
        <SetupWizardShell
            summary={summary}
            currentStepId={null}
            onSkip={null}
            onOpenStep={openSetupStep}
        >
            <LoadFailure
                testID="setup-steps-failure"
                text="A step of the setup did not load. You can do it later in the settings."
                isVisible={steps.isError}
                onRetry={steps.retry}
            />
            <DonePage onOpenApp={openApp} savesEnd={isOwner} isBusy={isBusy} />
        </SetupWizardShell>
    )
}

function StepPage({ param, setup }: SetupPageProps) {
    const { steps, statuses } = setup
    const isLate = useIsAfter(ANSWER_MS, steps.isReady)
    const id = paramToStepId(param)
    const step = steps.steps.find(candidate => candidate.id === id)
    const status = statuses.find(candidate => candidate.id === id)
    if (step && status?.isVisible) return <OpenStep step={step} status={status} setup={setup} />
    const isWaiting = step === undefined ? !steps.isReady : status?.isVisible === undefined
    return <SendOn param={param} href={isWaiting && !isLate ? null : setupHref('next')} />
}

interface OpenStepProps {
    step: LoadedSetupStep
    status: StepStatus
    setup: Setup
}

function OpenStep({ step: { id, label, Component }, status, setup }: OpenStepProps) {
    const { run, isBusy } = useSetupAction(setup.update)
    const failure = useCallback(
        (props: ErrorBoundaryProps) => <StepFailure label={label} {...props} />,
        [label]
    )
    const goOn = useGoOn(stepIdToParam(id))
    const next = () => void run(state => continueStep(state, status), goOn)
    const skip = () => void run(state => skipStep(state, id), goOn)
    return (
        <SetupWizardShell
            summary={setup.summary}
            currentStepId={id}
            onSkip={skip}
            onOpenStep={openSetupStep}
            isBusy={isBusy}
        >
            <RootErrorBoundary view={failure}>
                <Component next={next} />
            </RootErrorBoundary>
        </SetupWizardShell>
    )
}

/** In the place of a step that throws. Skip is in the frame, so the setup can go on. */
function StepFailure({ label, error, retry }: ErrorBoundaryProps & { label: string }) {
    useEffect(() => reportRenderError(error), [error])
    return (
        <View className="gap-2">
            <PageHeading text={label} />
            <LoadFailure
                testID="setup-step-failure"
                text="This step had an unexpected error. Try again, or skip it."
                isVisible
                onRetry={() => void retry()}
            />
        </View>
    )
}
