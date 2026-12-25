// What each destination of the form did with the open submission, and a new try for one that failed.
import { ResultRow, RunError } from '@tinycld/core/client/internal/components/rules/RunHistory'
import type { Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import { actionLabels, resultsOf } from '@tinycld/core/client/internal/lib/automation/run-results'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { useDeliveries } from '@tinycld/core/client/internal/lib/web-forms/use-deliveries'
import { useDestinations } from '@tinycld/core/client/internal/lib/web-forms/use-destinations'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import type {
    DeliveryRun,
    DeliveryState,
} from '@tinycld/core/shared/internal/lib/web-forms/delivery-run'
import { formatDateTime } from '@tinycld/core/shared/lib/format-utils'
import { Text, View } from 'react-native'

interface SubmissionDestinationsProps {
    formId: string
    submissionId: string
}

export function SubmissionDestinations({ formId, submissionId }: SubmissionDestinationsProps) {
    const destinations = useDestinations(formId)
    const { shown } = destinations
    const { runs, isError, retry } = useDeliveries({
        formId,
        submissionIds: [submissionId],
        detail: true,
    })
    // Only for the names: without it, the list shows the ref of an action
    const { catalog } = useAutomationCatalog()
    // With no rules, no destination shows, and the submission would look as if the form had none
    if (destinations.isError) return <DeliveryFailure isVisible onRetry={destinations.retry} />
    if (shown.length === 0) return null
    const labels = actionLabels(catalog)
    const rows = shown.map(rule => (
        <DestinationRun
            key={rule.id}
            rule={rule}
            run={runs?.find(run => run.rule === rule.id)}
            labels={labels}
            isLoaded={runs !== undefined}
            isFailed={isError}
            submissionId={submissionId}
        />
    ))
    return (
        <View className="gap-2" testID="web-form-submission-destinations">
            <Text className="text-sm font-semibold text-foreground">Destinations</Text>
            <DeliveryFailure isVisible={isError} onRetry={retry} />
            {rows}
        </View>
    )
}

export function DeliveryFailure({
    isVisible,
    onRetry,
}: {
    isVisible: boolean
    onRetry: () => void
}) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <View className="gap-2 items-start">
            <Text className="text-danger text-sm">The delivery state did not load.</Text>
            <Button variant="outline" size="sm" className={target} onPress={onRetry}>
                <ButtonText>Load again</ButtonText>
            </Button>
        </View>
    )
}

interface DestinationRunProps {
    rule: Rule
    run: DeliveryRun | undefined
    labels: ReadonlyMap<string, string>
    isLoaded: boolean
    isFailed: boolean
    submissionId: string
}

function DestinationRun(props: DestinationRunProps) {
    const { rule, run, labels, isLoaded, isFailed, submissionId } = props
    const isOn = rule.enabled ?? false
    // A retry runs a rule again for a record that it ran for, so with no run the server refuses one
    const isNotDelivered = run?.state === 'failed' || run?.state === 'skipped'
    return (
        <View
            className="gap-1.5 rounded-lg border border-border bg-surface-secondary p-3"
            testID={`web-form-destination-${rule.id}`}
        >
            <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Text className="min-w-0 shrink text-sm font-semibold text-foreground">
                    {rule.name}
                </Text>
                <OffMark isVisible={!isOn} />
            </View>
            <RunSummary run={run} labels={labels} isLoaded={isLoaded} isFailed={isFailed} />
            <RetryButton
                isVisible={isOn && isNotDelivered}
                ruleId={rule.id}
                recordId={submissionId}
            />
        </View>
    )
}

function OffMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">Off</Text>
}

const STATES: Record<DeliveryState, { label: string; color: string }> = {
    delivered: { label: 'Delivered', color: 'text-foreground' },
    failed: { label: 'Not delivered', color: 'text-danger' },
    // The result of the action below says why
    skipped: { label: 'Not delivered', color: 'text-danger' },
    running: { label: 'Running', color: 'text-muted-foreground' },
    unmatched: { label: "Didn't match", color: 'text-muted-foreground' },
}

interface RunSummaryProps {
    run: DeliveryRun | undefined
    labels: ReadonlyMap<string, string>
    isLoaded: boolean
    /** The call failed, and the error above says so. */
    isFailed: boolean
}

function RunSummary({ run, labels, isLoaded, isFailed }: RunSummaryProps) {
    if (!isLoaded && isFailed) return null
    if (!isLoaded) return <Text className="text-xs text-muted-foreground">Loading…</Text>
    if (run === undefined) {
        // Also a submission so old that the history of the rule no longer has its run
        return (
            <Text className="text-xs text-muted-foreground">
                This destination did not get this submission: the rule was not there or was off
                then, or its history is gone.
            </Text>
        )
    }
    const { label, color } = STATES[run.state]
    const results = resultsOf(run.results).map(result => (
        <ResultRow key={result.key} result={result} label={labels.get(result.ref) ?? result.ref} />
    ))
    return (
        <View className="gap-1">
            <Text className={`text-xs ${color}`}>
                {`${label} · ${formatDateTime(run.firedAt)}`}
            </Text>
            {results}
            <RunError text={run.error ?? null} />
        </View>
    )
}

interface RetryButtonProps {
    isVisible: boolean
    ruleId: string
    recordId: string
}

/** The new run shows here by itself: the count of the runs changes. */
function RetryButton({ isVisible, ruleId, recordId }: RetryButtonProps) {
    const { retry } = useRuleMutations()
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <ServerActionButton
            variant="outline"
            size="sm"
            className={`self-start ${target}`}
            isDisabled={retry.isPending}
            onPress={() => retry.mutate({ ruleId, recordId })}
            testID={`web-form-retry-${ruleId}`}
        >
            <ButtonText>{retry.isPending ? 'Starting…' : 'Retry'}</ButtonText>
        </ServerActionButton>
    )
}
