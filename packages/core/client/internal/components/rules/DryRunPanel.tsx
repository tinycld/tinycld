import { plainConditions, textOf } from '@tinycld/core/client/internal/lib/automation/draft'
import { DRY_RUN_REFUSALS } from '@tinycld/core/client/internal/lib/automation/rule-refusals'
import { recordValues } from '@tinycld/core/client/internal/lib/automation/rule-values'
import type { RuleForm } from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { explained } from '@tinycld/core/client/internal/lib/refusals'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { errorToString, logDefect } from '@tinycld/core/client/lib/errors'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import type {
    CatalogField,
    CatalogTrigger,
    DryRunRequest,
    DryRunResponse,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { Text, View } from 'react-native'

interface DryRunPanelProps {
    form: RuleForm
    trigger: CatalogTrigger | undefined
}

/** Tests the draft against the newest records, before it is saved. It runs no action. */
export function DryRunPanel({ form, trigger }: DryRunPanelProps) {
    // Such a trigger has no records
    if (trigger === undefined || trigger.synthetic !== undefined) return null
    const { triggerConfig, conditions, scope } = form.draft
    // A test of other conditions than the stored ones would say something false
    if (conditions.unread !== undefined) return null
    const request: DryRunRequest = {
        trigger: trigger.ref,
        triggerConfig,
        conditions: plainConditions(conditions),
        scope,
    }
    return (
        <DryRun
            // A change of the draft drops the result: it is of another rule
            key={textOf(request)}
            request={request}
            fields={trigger.fields}
            check={form.checkForTest}
        />
    )
}

const TEST_SHORTCUT: ButtonShortcut = { keys: '$mod+Enter', scope: 'modal', allowInInputs: true }

interface DryRunProps {
    request: DryRunRequest
    fields: CatalogField[]
    check: () => Promise<boolean>
}

function DryRun({ request, fields, check }: DryRunProps) {
    const { dryRun } = useRuleMutations()
    const touchTarget = useTouchTarget()
    const test = async () => {
        if (!(await check())) return
        dryRun.mutate(request, { onError: error => logDefect('automation.dry-run', error) })
    }
    return (
        <View
            className="rounded-xl border border-border bg-surface-secondary p-4"
            testID="rule-dry-run"
        >
            <ShortcutButton
                label={dryRun.isPending ? 'Testing…' : 'Test against recent items'}
                shortcut={TEST_SHORTCUT}
                variant="outline"
                size="sm"
                className={touchTarget}
                isDisabled={dryRun.isPending}
                onPress={() => void test()}
            />
            {/* It is there before its text: a screen reader can miss a region that comes with its text in it */}
            <View accessibilityLiveRegion="polite" className="gap-1.5">
                <TestError error={dryRun.error} />
                <TestResult result={dryRun.data} fields={fields} />
            </View>
        </View>
    )
}

function TestError({ error }: { error: Error | null }) {
    if (error === null) return null
    const text = errorToString(explained(error, DRY_RUN_REFUSALS))
    return <Text className="mt-3 text-sm text-danger">{text}</Text>
}

const MAX_MATCHES = 10
/** The values that name a record in one line. */
const MAX_VALUES = 2

interface TestResultProps {
    result: DryRunResponse | undefined
    fields: CatalogField[]
}

function TestResult({ result, fields }: TestResultProps) {
    if (result === undefined) return null
    const { total, matches } = result
    if (total === 0) {
        return (
            <Text className="mt-3 text-sm text-foreground">There are no recent items to test.</Text>
        )
    }
    const shown = matches.slice(0, MAX_MATCHES).map(({ id, summary }) => {
        const values = recordValues(summary, fields).slice(0, MAX_VALUES)
        const line = values.map(({ text }) => text).join(' · ') || id
        return (
            <Text key={id} className="text-sm text-muted-foreground" numberOfLines={2}>
                {line}
            </Text>
        )
    })
    return (
        <>
            <Text className="mt-3 text-sm text-foreground">
                {`Matched ${matches.length} of the last ${total}`}
            </Text>
            {shown}
            <MoreMatches count={matches.length - shown.length} />
        </>
    )
}

function MoreMatches({ count }: { count: number }) {
    if (count <= 0) return null
    return <Text className="text-xs text-muted-foreground">{`and ${count} more`}</Text>
}
