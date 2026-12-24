import { SortableDragHandle } from '@tinycld/core/client/components/SortableList'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import type { Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import {
    needsPackage,
    ruleSummary,
} from '@tinycld/core/client/internal/lib/automation/rule-summary'
import type { LastRun, RunState } from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { Switch } from '@tinycld/core/client/ui/switch'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { History, MoreVertical, Pencil, Play, Trash2 } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

export type RuleDialog = 'edit' | 'history' | 'delete'

interface RuleRowProps {
    rule: Rule
    /** Whose rights the rule uses, when this is not clear from the list. */
    runsAs: string | null
    catalog: CatalogResponse
    /** The owner turned off an app that the rule uses. This does not stop the rule. */
    usesClosedApp: boolean
    /** Without it, the row only shows the rule. */
    canEdit: boolean
    lastRun: LastRun | undefined
    /** Without a sign of it, a rule that failed would look like one that never ran. */
    isLastRunLoading: boolean
    onToggle: (enabled: boolean) => void
    onRunNow: () => void
    onOpen: (dialog: RuleDialog) => void
    menuButton: Ref<ViewInstance> | undefined
}

/** One rule of the list, in a row of a `SortableList` when `canEdit`. So it has no hook for data: see there. */
export function RuleRow(props: RuleRowProps) {
    const { rule, runsAs, catalog, usesClosedApp, canEdit, lastRun, isLastRunLoading } = props
    const isPhone = useBreakpoint() === 'mobile'
    const text = (
        <RuleText
            rule={rule}
            runsAs={runsAs}
            catalog={catalog}
            usesClosedApp={usesClosedApp}
            lastRun={lastRun}
            isLastRunLoading={isLastRunLoading}
        />
    )
    if (!canEdit) {
        return (
            <View testID="rule-row" className="border-b border-border px-1 py-3">
                {text}
            </View>
        )
    }
    // Beside the controls, a phone has too little space for the text
    if (isPhone) {
        return (
            <View testID="rule-row" className="gap-1 border-b border-border px-1 py-2">
                <View className="flex-row items-center">
                    <SortableDragHandle />
                    <View className="flex-1" />
                    <RuleControls {...props} />
                </View>
                {text}
            </View>
        )
    }
    return (
        <View
            testID="rule-row"
            className="flex-row items-center gap-3 border-b border-border px-1 py-3"
        >
            <SortableDragHandle />
            {text}
            <RuleControls {...props} />
        </View>
    )
}

type RuleTextProps = Pick<
    RuleRowProps,
    'rule' | 'runsAs' | 'catalog' | 'usesClosedApp' | 'lastRun' | 'isLastRunLoading'
>

function RuleText(props: RuleTextProps) {
    const { rule, runsAs, catalog, usesClosedApp, lastRun, isLastRunLoading } = props
    return (
        <View className="min-w-0 shrink grow gap-0.5">
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                <Text className="min-w-0 shrink text-sm font-semibold text-foreground">
                    {rule.name}
                </Text>
                <NeedsPackage name={needsPackage(rule, catalog)} />
                <OffMark isVisible={!rule.enabled} />
            </View>
            <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                {ruleSummary(rule, catalog)}
            </Text>
            <ClosedAppLine isVisible={usesClosedApp && rule.enabled === true} />
            <RunsAsLine text={runsAs} />
            <LastRunLine
                lastRun={lastRun}
                isLoading={isLastRunLoading}
                failures={rule.failed_runs ?? 0}
            />
        </View>
    )
}

/** Else a person who turned the app off could think that its rules stopped too. */
function ClosedAppLine({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="text-xs text-muted-foreground">
            An app of this rule is turned off. The rule still runs.
        </Text>
    )
}

function RunsAsLine({ text }: { text: string | null }) {
    if (text === null) return null
    return (
        <Text className="text-xs text-muted-foreground" testID="rule-runs-as">
            {text}
        </Text>
    )
}

function NeedsPackage({ name }: { name: string | null }) {
    if (name === null) return null
    return (
        <Text className="rounded-full bg-warning-soft px-1.5 py-0.5 text-xs text-warning-soft-foreground">
            needs {name}
        </Text>
    )
}

/** For a person who sees no switch, and for one who does not see its color. */
function OffMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">Off</Text>
}

const LAST_RUN: Record<RunState, string> = {
    running: 'Running, started',
    failed: 'Failed',
    matched: 'Ran',
    unmatched: "Didn't match",
}

interface LastRunLineProps {
    lastRun: LastRun | undefined
    isLoading: boolean
    failures: number
}

function LastRunLine({ lastRun, isLoading, failures }: LastRunLineProps) {
    // One of the three queries can be there before the others, and its run is then maybe not the last one
    if (isLoading)
        return <Text className="text-xs text-muted-foreground">Loading the last run…</Text>
    if (lastRun === undefined) return null
    const { state, firedAt } = lastRun
    const color = state === 'failed' ? 'text-danger' : 'text-muted-foreground'
    const count = failures > 1 ? ` · Failed ${failures} times in a row` : ''
    return (
        <Text className={`text-xs ${color}`} testID="rule-last-run">
            {`${LAST_RUN[state]} ${formatTimeAgo(firedAt)}${count}`}
        </Text>
    )
}

function RuleControls(props: RuleRowProps) {
    const { rule, catalog, onToggle, onRunNow, onOpen, menuButton } = props
    const trigger = catalog.triggers.find(({ ref }) => ref === rule.trigger_ref)
    const isOn = rule.enabled ?? false
    return (
        <View className="flex-row items-center gap-1">
            <Switch
                value={isOn}
                onValueChange={onToggle}
                accessibilityLabel={`${isOn ? 'Disable' : 'Enable'} ${rule.name}`}
            />
            <RuleMenu
                rule={rule}
                // Another trigger needs a record, which only a change of one gives
                canRunNow={trigger?.synthetic !== undefined}
                onRunNow={onRunNow}
                onOpen={onOpen}
                buttonRef={menuButton}
            />
        </View>
    )
}

interface RuleMenuProps {
    rule: Rule
    canRunNow: boolean
    onRunNow: () => void
    onOpen: RuleRowProps['onOpen']
    buttonRef: Ref<ViewInstance> | undefined
}

function RuleMenu({ rule, canRunNow, onRunNow, onOpen, buttonRef }: RuleMenuProps) {
    const color = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    return (
        <Menu
            title={rule.name}
            placement="bottom-end"
            trigger={
                <Pressable
                    ref={buttonRef}
                    accessibilityRole="button"
                    accessibilityLabel={`More actions for ${rule.name}`}
                    className={`items-center justify-center rounded-full p-2 hover:bg-foreground/10 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
                    testID="rule-row-menu"
                >
                    <MoreVertical size={16} color={color} />
                </Pressable>
            }
        >
            <Menu.Item label="Edit" icon={Pencil} onSelect={() => onOpen('edit')} />
            <Menu.Item label="Run history" icon={History} onSelect={() => onOpen('history')} />
            <RunNowItem isVisible={canRunNow} onSelect={onRunNow} />
            <Menu.Separator />
            <Menu.Item
                label="Delete"
                icon={Trash2}
                onSelect={() => onOpen('delete')}
                isDestructive
                testID="rule-row-delete"
            />
        </Menu>
    )
}

function RunNowItem({ isVisible, onSelect }: { isVisible: boolean; onSelect: () => void }) {
    if (!isVisible) return null
    return <Menu.Item label="Run now" icon={Play} onSelect={onSelect} />
}
