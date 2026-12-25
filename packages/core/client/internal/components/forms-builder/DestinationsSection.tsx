// The destinations of a web form, on the Publish tab: rules of the organization with the trigger of this form. The
// builder, the row and the history are those of the other rules.

import { RuleBuilder } from '@tinycld/core/client/components/rules/RuleBuilder'
import { SortableList } from '@tinycld/core/client/components/SortableList'
import { type RuleDialog, RuleRow } from '@tinycld/core/client/internal/components/rules/RuleRow'
import { RunHistory } from '@tinycld/core/client/internal/components/rules/RunHistory'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { mergeReorderedSubset } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import { useLastRuns } from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { useDestinations } from '@tinycld/core/client/internal/lib/web-forms/use-destinations'
import { FORM_SUBMITTED_TRIGGER } from '@tinycld/core/client/lib/automation/form-trigger'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Plus } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

interface DestinationsSectionProps {
    formId: string
    formName: string
}

type DialogKind = RuleDialog | 'create'

export function DestinationsSection({ formId, formName }: DestinationsSectionProps) {
    const destinations = useDestinations(formId)
    const { dialog, open, close } = useDialogs<DialogKind, Rule>('create')
    const target = useFingerTarget()
    const addButton = useRef<ViewInstance>(null)
    const menuButton = useRef<ViewInstance>(null)
    return (
        <View className="gap-3 border-t border-border pt-4" testID="web-form-destinations">
            <View className="gap-1">
                <Text className="text-foreground text-lg font-semibold">Destinations</Text>
                <Text className="text-sm text-muted-foreground">
                    Each destination is an organization rule that runs for every submission.
                </Text>
            </View>
            <DestinationList
                destinations={destinations}
                onOpen={open}
                menuButton={menuButton}
                openedId={dialog.row?.id}
            />
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={addButton as unknown as Ref<never>}
                variant="outline"
                className={`self-start ${target}`}
                onPress={() => open('create')}
                testID="web-form-add-destination"
            >
                <ButtonIcon as={Plus} />
                <ButtonText>Add destination</ButtonText>
            </Button>
            <DestinationDialog
                key={dialog.id}
                dialog={dialog}
                formId={formId}
                formName={formName}
                onClose={close}
                // The delete takes the row away, with the button that opened the dialog
                focusAfterDelete={() => (menuButton.current ?? addButton.current)?.focus()}
            />
        </View>
    )
}

interface DestinationListProps {
    destinations: ReturnType<typeof useDestinations>
    onOpen: (dialog: RuleDialog, rule: Rule) => void
    menuButton: Ref<ViewInstance>
    openedId: string | undefined
}

const idOf = ({ id }: Rule) => id
const nameOf = ({ name }: Rule) => name

function DestinationList({ destinations, onOpen, menuButton, openedId }: DestinationListProps) {
    const { catalog, isError, retry } = useAutomationCatalog()
    const { lastRuns, isReady: hasLastRuns, isError: hasNoLastRuns } = useLastRuns()
    const { reorder, setEnabled, runNow } = useRuleMutations()
    if (destinations.isError || isError) {
        const again = () => {
            if (destinations.isError) destinations.retry()
            if (isError) retry()
        }
        return <LoadFailure testID="destinations-failure" what="page" isVisible onRetry={again} />
    }
    if (!destinations.isReady || catalog === undefined) return <ListMessage text="Loading…" />
    if (destinations.shown.length === 0) return null
    return (
        <SortableList
            data={destinations.shown}
            keyExtractor={idOf}
            labelOf={nameOf}
            // The other rules of the organization keep their places
            onReorder={moved =>
                reorder.mutateAsync(
                    mergeReorderedSubset(destinations.all.map(idOf), moved.map(idOf))
                )
            }
            renderItem={({ item: rule }) => (
                <RuleRow
                    rule={rule}
                    runsAs={null}
                    catalog={catalog}
                    closedApp={null}
                    canEdit
                    lastRun={lastRuns.get(rule.id)}
                    isLastRunLoading={!hasLastRuns && !hasNoLastRuns}
                    onToggle={enabled => setEnabled.mutate({ id: rule.id, enabled })}
                    onRunNow={() => runNow.mutate({ id: rule.id, name: rule.name })}
                    onOpen={dialog => onOpen(dialog, rule)}
                    menuButton={rule.id === openedId ? menuButton : undefined}
                />
            )}
        />
    )
}

interface DestinationDialogProps extends DestinationsSectionProps {
    dialog: ReturnType<typeof useDialogs<DialogKind, Rule>>['dialog']
    onClose: () => void
    focusAfterDelete: () => void
}

function DestinationDialog(props: DestinationDialogProps) {
    const { dialog, formId, formName, onClose, focusAfterDelete } = props
    const { isOpen, kind, row: rule } = dialog
    if (kind === 'history' && rule) {
        return <RunHistory isOpen={isOpen} ruleId={rule.id} onClose={onClose} />
    }
    if (kind === 'delete' && rule) {
        return (
            <DeleteDestination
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
            scope="org"
            ruleId={rule?.id}
            preset={{
                trigger: FORM_SUBMITTED_TRIGGER,
                triggerConfig: { form: formId },
                name: `${formName}: `,
            }}
        />
    )
}

interface DeleteDestinationProps {
    isOpen: boolean
    rule: Rule
    onClose: () => void
    onRestoreFocus: () => void
}

function DeleteDestination({ isOpen, rule, onClose, onRestoreFocus }: DeleteDestinationProps) {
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
