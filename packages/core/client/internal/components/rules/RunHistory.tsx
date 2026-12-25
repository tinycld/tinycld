import type { FerrobaseRow } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveInfiniteQuery } from '@tanstack/react-db'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import { recordValues } from '@tinycld/core/client/internal/lib/automation/rule-values'
import {
    actionLabels,
    type RunResult,
    resultsOf,
} from '@tinycld/core/client/internal/lib/automation/run-results'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import {
    type RunState,
    stateOfRun,
} from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { useRule } from '@tinycld/core/client/internal/lib/automation/use-rule'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import schema from '@tinycld/core/schema'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { Text, View } from 'react-native'

interface RunHistoryProps {
    isOpen: boolean
    ruleId: string
    onClose: () => void
}

/** What a rule did, the newest run first. It is live. */
export function RunHistory({ isOpen, ruleId, onClose }: RunHistoryProps) {
    const opened = useRule(ruleId)
    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Run history"
            description={opened.rule?.name}
            size="md"
            testID="run-history"
        >
            <Dialog.Body>
                <HistoryBody {...opened} />
            </Dialog.Body>
        </Dialog>
    )
}

function HistoryBody({ rule, isLoading, isError, retry }: ReturnType<typeof useRule>) {
    if (isError) {
        return <LoadFailure testID="run-history-failure" what="page" isVisible onRetry={retry} />
    }
    if (isLoading) return <ListMessage text="Loading…" />
    if (rule === undefined) return <ListMessage text="This rule does not exist any more." />
    return <RunsForRole rule={rule} />
}

/** The server gives a member the rule and none of its runs, so the list would say that there are no runs. */
function RunsForRole({ rule }: { rule: Rule }) {
    const { isAdmin, isReady, isError, retry } = useCurrentRole()
    if (rule.scope === 'org' && !isAdmin) {
        if (isError) {
            const again = () => void retry()
            return (
                <LoadFailure testID="run-history-failure" what="page" isVisible onRetry={again} />
            )
        }
        if (!isReady) return <ListMessage text="Loading…" />
        return (
            <ListMessage text="Only an owner or an admin can see the runs of a rule of the organization." />
        )
    }
    return <Runs rule={rule} />
}

const PAGE_SIZE = 20

function useRuns(ruleId: string) {
    const runs = usePackage('core').collection(schema.rule_runs)
    const query = useLiveInfiniteQuery(
        q =>
            q
                .from({ run: runs })
                .where(({ run }) => eq(run.rule, ruleId))
                .orderBy(({ run }) => run.fired_at, 'desc'),
        { queryKey: ['rule-runs', ruleId], pageSize: PAGE_SIZE }
    )
    const retry = () => {
        reloadQuery(runs, query.collection).catch(error => logFailure('automation.runs', error))
    }
    return { ...query, retry }
}

function Runs({ rule }: { rule: Rule }) {
    const { data, isReady, isLoadingError, isCrashed, retry, ...pages } = useRuns(rule.id)
    // Only for the names: without it, the history shows the ref of an action
    const { catalog } = useAutomationCatalog()
    if (isLoadingError || isCrashed) {
        return <LoadFailure testID="run-history-failure" what="page" isVisible onRetry={retry} />
    }
    if (!isReady) return <ListMessage text="Loading…" />
    if (data.length === 0) return <ListMessage text="No runs yet." />
    const rows = data.map(run => <RunRow key={run.id} run={run} rule={rule} catalog={catalog} />)
    return (
        <View className="gap-2">
            {rows}
            <LoadMore
                isVisible={pages.hasNextPage}
                isLoading={pages.isFetchingNextPage}
                onPress={() => void pages.fetchNextPage()}
            />
        </View>
    )
}

interface LoadMoreProps {
    isVisible: boolean
    isLoading: boolean
    onPress: () => void
}

function LoadMore({ isVisible, isLoading, onPress }: LoadMoreProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            variant="outline"
            size="sm"
            className={`self-center ${touchTarget}`}
            isDisabled={isLoading}
            onPress={onPress}
        >
            <ButtonText>{isLoading ? 'Loading…' : 'Load more'}</ButtonText>
        </Button>
    )
}

type Run = FerrobaseRow<typeof schema.rule_runs>

interface RunRowProps {
    run: Run
    rule: Rule
    catalog: CatalogResponse | undefined
}

const TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

function RunRow({ run, rule, catalog }: RunRowProps) {
    const state = stateOfRun(run)
    const trigger = catalog?.triggers.find(({ ref }) => ref === rule.trigger_ref)
    const labels = actionLabels(catalog)
    const values = recordValues(run.trigger_summary, trigger?.fields ?? []).map(
        ({ key, label, text }) => (
            <Text key={key} className="text-xs text-muted-foreground" numberOfLines={3}>
                {`${label}: ${text}`}
            </Text>
        )
    )
    const results = resultsOf(run.results).map(result => (
        <ResultRow key={result.key} result={result} label={labels.get(result.ref) ?? result.ref} />
    ))
    return (
        <View
            className="gap-1.5 rounded-lg border border-border bg-surface-secondary p-3"
            testID="rule-run"
        >
            <View className="flex-row items-center justify-between gap-2">
                <StatePill state={state} />
                <Text className="text-xs text-muted-foreground">
                    {new Date(run.fired_at).toLocaleString(undefined, TIME)}
                </Text>
            </View>
            {values}
            {results}
            <RunError text={run.error} />
            <RunAgain
                // A run that is not at its end would then be there two times
                isVisible={run.record_id !== null && state !== 'running'}
                ruleId={rule.id}
                recordId={run.record_id ?? ''}
            />
        </View>
    )
}

// `muted` is the color of a quiet text, not of a surface
const PLAIN = 'border border-border bg-background'
const PILLS: Record<RunState, { label: string; box: string; text: string }> = {
    running: { label: 'Running', box: PLAIN, text: 'text-foreground' },
    failed: { label: 'Failed', box: 'bg-danger-soft', text: 'text-danger' },
    matched: { label: 'Matched', box: 'bg-success-soft', text: 'text-success-soft-foreground' },
    unmatched: { label: "Didn't match", box: PLAIN, text: 'text-foreground' },
}

function StatePill({ state }: { state: RunState }) {
    const { label, box, text } = PILLS[state]
    return (
        <View className={`rounded-full px-2 py-0.5 ${box}`}>
            <Text className={`text-xs font-semibold ${text}`}>{label}</Text>
        </View>
    )
}

// An action that chose not to act is no failure and no success
const MARKS: Record<RunResult['status'], { mark: string; label: string; color: string }> = {
    ok: { mark: '✓', label: 'Done', color: 'text-success' },
    skipped: { mark: '–', label: 'Skipped', color: 'text-muted-foreground' },
    error: { mark: '✗', label: 'Failed', color: 'text-danger' },
}

export function ResultRow({ result, label }: { result: RunResult; label: string }) {
    const { mark, label: state, color } = MARKS[result.status]
    return (
        <View testID={`run-result-${result.status}`}>
            <Text className="text-xs text-foreground">
                <Text className={`font-semibold ${color}`}>{`${mark} ${state}`}</Text>
                {`  ${label}`}
            </Text>
            <ResultMessage text={result.message} />
        </View>
    )
}

function ResultMessage({ text }: { text: string | undefined }) {
    if (!text) return null
    return <Text className="pl-4 text-xs text-muted-foreground">{text}</Text>
}

export function RunError({ text }: { text: string | null }) {
    if (!text) return null
    return <Text className="text-xs text-danger">{text}</Text>
}

interface RunAgainProps {
    isVisible: boolean
    ruleId: string
    recordId: string
}

/** Runs the rule for the same record. The new run comes at the top of the list. */
function RunAgain({ isVisible, ruleId, recordId }: RunAgainProps) {
    const { retry } = useRuleMutations()
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <ServerActionButton
            variant="outline"
            size="sm"
            className={`self-start ${touchTarget}`}
            isDisabled={retry.isPending}
            onPress={() => retry.mutate({ ruleId, recordId })}
        >
            <ButtonText>{retry.isPending ? 'Starting…' : 'Run again'}</ButtonText>
        </ServerActionButton>
    )
}
