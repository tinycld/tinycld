import { MoveAnnouncement } from '@tinycld/core/client/internal/components/MoveAnnouncement'
import { ActionEntry } from '@tinycld/core/client/internal/components/rules/ActionEntry'
import { RuleCard } from '@tinycld/core/client/internal/components/rules/RuleCard'
import {
    ADD,
    AddButton,
    noTriggerHint,
    OptionMenu,
    Problem,
    problemAt,
    useFocusTarget,
    useRemovalFocus,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import { usePackageGroups } from '@tinycld/core/client/internal/components/rules/use-package-groups'
import { compatibleActions } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import type { RuleForm } from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import type {
    CatalogAction,
    CatalogResponse,
    CatalogTrigger,
    RuleActionItem,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { type Ref, useState } from 'react'
import type { ViewInstance } from 'react-native'

interface ActionsCardProps {
    form: RuleForm
    catalog: CatalogResponse
    trigger: CatalogTrigger | undefined
    /** The rule as the builder opened it: it tells which secrets the server has. */
    stored: RuleDraft | undefined
}

const uidOf = ({ uid }: RuleActionItem) => uid

/** The THEN of the rule. */
export function ActionsCard({ form, catalog, trigger, stored }: ActionsCardProps) {
    const { actions } = form.draft
    const focus = useRemovalFocus()
    const addButton = useFocusTarget(focus, ADD)
    // The first input of a new action gets the focus
    const [added, setAdded] = useState<string>()
    const actionOf = (ref: string) => catalog.actions.find(action => action.ref === ref)
    const moves = useRowMoves({
        data: actions,
        keyExtractor: uidOf,
        labelOf: ({ ref }) => actionOf(ref)?.label ?? ref,
        onReorder: form.setActions,
    })
    const entries = actions.map((item, index) => (
        <ActionEntry
            key={item.uid}
            form={form}
            item={item}
            index={index}
            action={actionOf(item.ref)}
            trigger={trigger}
            stored={stored?.actions.find(({ uid }) => uid === item.uid)}
            moves={moves}
            focus={focus}
            isNew={item.uid === added}
        />
    ))
    return (
        <RuleCard
            title="THEN"
            isDisabled={trigger === undefined}
            disabledHint={noTriggerHint(form.draft)}
        >
            {entries}
            <MoveAnnouncement {...moves.announcement} />
            <Problem text={problemAt(form.errors, 'actions')} />
            <AddActionMenu
                buttonRef={addButton}
                actions={trigger ? compatibleActions(catalog, trigger) : []}
                isDisabled={trigger === undefined}
                onSelect={ref => setAdded(form.addAction(ref))}
            />
        </RuleCard>
    )
}

/** The labels that more than one package has, such as "Move to folder". */
function sharedLabels(actions: readonly CatalogAction[]): ReadonlySet<string> {
    const owners = new Map<string, string>()
    const shared = new Set<string>()
    for (const { label, pkg } of actions) {
        const owner = owners.get(label) ?? pkg
        owners.set(label, owner)
        if (owner !== pkg) shared.add(label)
    }
    return shared
}

interface AddActionMenuProps {
    buttonRef: Ref<ViewInstance>
    actions: CatalogAction[]
    isDisabled: boolean
    onSelect: (ref: string) => void
}

function AddActionMenu({ buttonRef, actions, isDisabled, onSelect }: AddActionMenuProps) {
    const groups = usePackageGroups(actions)
    // Only of the choices that the menu shows: an app that is turned off is not in the groups
    const shared = sharedLabels(groups.flatMap(({ items }) => items))
    const labelOf = ({ label, pkg, available }: CatalogAction, name: string) => {
        if (!available) return `${label} (needs ${pkg})`
        return shared.has(label) ? `${label} (${name})` : label
    }
    const sections = groups.map(({ pkg, label, items }) => ({
        id: pkg,
        label,
        options: items.map(action => ({
            id: action.ref,
            label: labelOf(action, label),
            testID: `action-option-${action.ref}`,
            isDisabled: !action.available,
        })),
    }))
    return (
        <OptionMenu
            title="Add an action"
            // `RuleCard` stops only the pointer
            trigger={<AddButton ref={buttonRef} label="add action" disabled={isDisabled} />}
            sections={sections}
            onSelect={onSelect}
        />
    )
}
