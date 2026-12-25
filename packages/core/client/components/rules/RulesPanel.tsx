import { usePackage } from '@ferrobase/client/react'
import { and, eq } from '@tanstack/db'
import { materialize } from '@tanstack/react-db'
import { RuleBuilder } from '@tinycld/core/client/components/rules/RuleBuilder'
import { SortableList } from '@tinycld/core/client/components/SortableList'
import { type RuleDialog, RuleRow } from '@tinycld/core/client/internal/components/rules/RuleRow'
import { RunHistory } from '@tinycld/core/client/internal/components/rules/RunHistory'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    type OpenedDialog,
    useDialogs,
} from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { mergeReorderedSubset } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { Rule, RuleScope } from '@tinycld/core/client/internal/lib/automation/draft'
import {
    closedAppText,
    runsAsText,
} from '@tinycld/core/client/internal/lib/automation/rule-summary'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import { useLastRuns } from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { useGateOf } from '@tinycld/core/client/internal/lib/closed-packages'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import schema from '@tinycld/core/schema'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { Plus } from 'lucide-react-native'
import { type Ref, useMemo, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

export interface RulesPanelProps {
    scope: RuleScope
    /** Shows only the rules whose trigger is of this package. */
    pkgFilter?: string
    /** The user can write the rules: personal ones always, those of the organization as an owner or an admin. */
    canEdit: boolean
}

function useRules(scope: RuleScope, pkgFilter: string | undefined) {
    const rules = usePackage('core').collection(schema.rules)
    const users = useUsers()
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useMyLiveQuery(
        (q, { userId }) => {
            const all = q.from({ rule: rules })
            const ofScope =
                scope === 'org'
                    ? all.where(({ rule }) => eq(rule.scope, 'org'))
                    : all.where(({ rule }) =>
                          and(eq(rule.scope, 'personal'), eq(rule.owner, userId))
                      )
            return ofScope.select(({ rule }) => ({
                ...rule,
                ownerRow: materialize(
                    q
                        .from({ user: users })
                        .where(({ user }) => eq(user.id, rule.owner))
                        .findOne()
                ),
            }))
        },
        { queryKey: ['rules', scope] }
    )
    // In the order in which they run
    const all = useMemo(
        () =>
            [...(data ?? [])].sort(
                (a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1)
            ),
        [data]
    )
    const shown = useMemo(
        () => all.filter(rule => !pkgFilter || parseRefSafe(rule.trigger_ref).pkg === pkgFilter),
        [all, pkgFilter]
    )
    return {
        all,
        shown,
        isReady,
        isError: isLoadingError || isCrashed,
        retry: () => {
            reloadQuery(rules, query).catch(error => logFailure('automation.rules', error))
        },
    }
}

type ListedRule = ReturnType<typeof useRules>['all'][number]
type DialogKind = RuleDialog | 'create'

const NEW_SHORTCUT: ButtonShortcut = { keys: 'n', scope: 'list', group: 'Rules' }

/** The rules of the user or of the organization, with the dialogs that make, change and explain them. */
export function RulesPanel({ scope, pkgFilter, canEdit }: RulesPanelProps) {
    const rules = useRules(scope, pkgFilter)
    const { dialog, open, close } = useDialogs<DialogKind, Rule>('create')
    const scopeOwner = useShortcutScope('list')
    const touchTarget = useTouchTarget()
    const newButton = useRef<ViewInstance>(null)
    const menuButton = useRef<ViewInstance>(null)
    return (
        <View className="gap-3">
            <NewRuleButton
                ref={newButton}
                isVisible={canEdit}
                scopeOwner={scopeOwner}
                className={touchTarget}
                onPress={() => open('create')}
            />
            <RuleList
                // Not the whole panel: an open dialog stays when the list below it changes
                key={scope}
                rules={rules}
                canEdit={canEdit}
                onOpen={open}
                menuButton={menuButton}
                openedId={dialog.row?.id}
            />
            <PanelDialog
                key={dialog.id}
                dialog={dialog}
                scope={scope}
                pkgFilter={pkgFilter}
                onClose={close}
                // The delete takes the row away, with the button that opened the dialog
                focusAfterDelete={() => {
                    const target = menuButton.current ?? newButton.current
                    if (target) moveFocus(target)
                }}
            />
        </View>
    )
}

interface NewRuleButtonProps {
    ref: Ref<ViewInstance>
    isVisible: boolean
    scopeOwner: ReturnType<typeof useShortcutScope>
    className: string
    onPress: () => void
}

function NewRuleButton({ isVisible, className, ...props }: NewRuleButtonProps) {
    if (!isVisible) return null
    return (
        <ShortcutButton
            label="New rule"
            icon={Plus}
            shortcut={NEW_SHORTCUT}
            serverAction
            size="sm"
            className={`self-start ${className}`}
            testID="rule-new"
            {...props}
        />
    )
}

interface RuleListProps {
    rules: ReturnType<typeof useRules>
    canEdit: boolean
    onOpen: (dialog: RuleDialog, rule: Rule) => void
    /** Gets the menu button of the row `openedId`, while that row is there. */
    menuButton: Ref<ViewInstance>
    openedId: string | undefined
}

function RuleList({ rules, ...props }: RuleListProps) {
    const { catalog, isError, retry } = useAutomationCatalog()
    const { isReady, shown } = rules
    if (rules.isError || isError) {
        const again = () => {
            if (rules.isError) rules.retry()
            if (isError) retry()
        }
        return <LoadFailure testID="rules-failure" what="page" isVisible onRetry={again} />
    }
    if (!isReady || catalog === undefined) return <ListMessage text="Loading…" />
    if (shown.length === 0) {
        const text = props.canEdit
            ? 'No rules yet — automate repetitive steps with a rule.'
            : 'No rules yet.'
        return <ListMessage text={text} />
    }
    return <RuleRows rules={rules} catalog={catalog} {...props} />
}

const idOf = ({ id }: Rule) => id
const nameOf = ({ name }: Rule) => name

function RuleRows(props: RuleListProps & { catalog: CatalogResponse }) {
    const { rules, catalog, canEdit, onOpen, menuButton, openedId } = props
    const { lastRuns, isReady: hasLastRuns, isError: hasNoLastRuns } = useLastRuns()
    const { reorder, setEnabled, runNow } = useRuleMutations()
    const gateOf = useGateOf()
    const rowOf = (rule: ListedRule) => (
        <RuleRow
            rule={rule}
            runsAs={runsAsText(rule, rule.ownerRow)}
            catalog={catalog}
            closedApp={closedAppText(rule, catalog, gateOf)}
            canEdit={canEdit}
            lastRun={lastRuns.get(rule.id)}
            isLastRunLoading={!hasLastRuns && !hasNoLastRuns}
            onToggle={enabled => setEnabled.mutate({ id: rule.id, enabled })}
            onRunNow={() => runNow.mutate({ id: rule.id, name: rule.name })}
            onOpen={dialog => onOpen(dialog, rule)}
            menuButton={rule.id === openedId ? menuButton : undefined}
        />
    )
    if (!canEdit) {
        const rows = rules.shown.map(rule => <View key={rule.id}>{rowOf(rule)}</View>)
        return (
            <View>
                <LastRunsFailure isVisible={hasNoLastRuns} />
                {rows}
            </View>
        )
    }
    return (
        <View>
            <LastRunsFailure isVisible={hasNoLastRuns} />
            <SortableList
                data={rules.shown}
                keyExtractor={idOf}
                labelOf={nameOf}
                // The rules of other packages keep their places
                onReorder={moved =>
                    reorder.mutateAsync(mergeReorderedSubset(rules.all.map(idOf), moved.map(idOf)))
                }
                renderItem={({ item }) => rowOf(item)}
            />
        </View>
    )
}

/** Else a rule that failed would look like one that never ran. The rules themselves still work. */
function LastRunsFailure({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="text-sm text-danger">
            The last runs did not load. The run history of a rule can still have them.
        </Text>
    )
}

interface PanelDialogProps {
    dialog: OpenedDialog<DialogKind, Rule>
    scope: RuleScope
    pkgFilter: string | undefined
    onClose: () => void
    focusAfterDelete: () => void
}

function PanelDialog({ dialog, scope, pkgFilter, onClose, focusAfterDelete }: PanelDialogProps) {
    const { isOpen, kind, row: rule } = dialog
    if (kind === 'history' && rule) {
        return <RunHistory isOpen={isOpen} ruleId={rule.id} onClose={onClose} />
    }
    if (kind === 'delete' && rule) {
        return (
            <DeleteRuleDialog
                isOpen={isOpen}
                rule={rule}
                onClose={onClose}
                onRestoreFocus={focusAfterDelete}
            />
        )
    }
    return (
        <RuleBuilder
            isOpen={isOpen}
            onClose={onClose}
            scope={scope}
            ruleId={rule?.id}
            presetPkg={pkgFilter}
        />
    )
}

interface DeleteRuleDialogProps {
    isOpen: boolean
    rule: Rule
    onClose: () => void
    onRestoreFocus: () => void
}

function DeleteRuleDialog({ isOpen, rule, onClose, onRestoreFocus }: DeleteRuleDialogProps) {
    const { remove } = useRuleMutations()
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={onClose}
            // Also after a failure, which shows a message of its own
            onConfirm={() => remove.mutate(rule.id, { onSettled: onClose })}
            title={`Delete "${rule.name}"?`}
            message="Its run history goes away too. This cannot be undone."
            confirmLabel="Delete"
            isDestructive
            isSubmitting={remove.isPending}
            onRestoreFocus={onRestoreFocus}
        />
    )
}
