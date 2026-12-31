import { ConditionGroupBox } from '@tinycld/core/client/internal/components/rules/ConditionGroupBox'
import { MatchPillPair } from '@tinycld/core/client/internal/components/rules/MatchPillPair'
import { RuleCard } from '@tinycld/core/client/internal/components/rules/RuleCard'
import {
    ADD,
    AddButton,
    noTriggerHint,
    Problem,
    problemAt,
    useFocusTarget,
    useRemovalFocus,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import {
    addGroup,
    type DraftConditions,
    newGroup,
    operatorLabel,
    setTopMatch,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { RuleForm } from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import type { CatalogTrigger } from '@tinycld/core/shared/internal/lib/automation/api'
import { useState } from 'react'
import { Text, View } from 'react-native'

interface ConditionsCardProps {
    form: RuleForm
    trigger: CatalogTrigger | undefined
}

/**
 * The IF of the rule. Before the first condition, a row is ready that is not in the draft: a user who does not touch it
 * can save a rule with no conditions. The first change puts it in the draft.
 */
export function ConditionsCard(props: ConditionsCardProps) {
    const { trigger, conditions } = props.form.draft
    if (conditions.unread !== undefined) return <UnreadConditions form={props.form} />
    if (props.trigger === undefined && trigger !== '') {
        return <StoredConditions hint={noTriggerHint({ trigger })} conditions={conditions} />
    }
    return <ConditionInputs {...props} />
}

/** For conditions of another form, such as those of a newer version: a save must not lose them. */
function UnreadConditions({ form }: { form: RuleForm }) {
    const touchTarget = useTouchTarget()
    return (
        <RuleCard title="IF">
            <Text className="text-sm text-foreground">
                This version of the app cannot show the conditions of this rule. When you save, they
                stay as they are.
            </Text>
            <Text className="text-xs text-muted-foreground">
                If you replace them, the rule starts with no conditions and runs each time.
            </Text>
            <Button
                variant="outline"
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={() => form.setConditions({ match: 'all', groups: [] })}
                testID="rule-replace-conditions"
            >
                <ButtonText>Replace the conditions</ButtonText>
            </Button>
        </RuleCard>
    )
}

interface StoredConditionsProps {
    hint: string
    conditions: DraftConditions
}

/** Only texts: without the trigger, nothing tells the type of a field. */
function StoredConditions({ hint, conditions }: StoredConditionsProps) {
    const rows = conditions.groups
        .flatMap(group => group.conditions)
        .map(({ uid, field, op, value = '' }) => (
            <Text key={uid} className="text-sm text-foreground">
                {`${field} ${operatorLabel(op)} ${value}`.trim()}
            </Text>
        ))
    return (
        <RuleCard title="IF">
            <Text className="text-xs text-muted-foreground">{hint}</Text>
            {rows}
        </RuleCard>
    )
}

function ConditionInputs({ form, trigger }: ConditionsCardProps) {
    const [ready] = useState(newGroup)
    const focus = useRemovalFocus()
    const addButton = useFocusTarget(focus, ADD)
    const { conditions } = form.draft
    const isDisabled = trigger === undefined || trigger.synthetic !== undefined
    const isEmpty = conditions.groups.length === 0
    const shown: DraftConditions = isEmpty ? { ...conditions, groups: [ready] } : conditions
    const boxes = isDisabled
        ? null
        : shown.groups.map((group, index) => (
              <ConditionGroupBox
                  key={group.uid}
                  conditions={shown}
                  group={group}
                  index={index}
                  fields={trigger.fields}
                  errors={form.errors}
                  onChange={form.setConditions}
                  canRemove={!isEmpty}
                  focus={focus}
              />
          ))
    return (
        <RuleCard
            title="IF"
            isDisabled={isDisabled}
            disabledHint={
                trigger ? 'This trigger has no fields to filter on' : noTriggerHint(form.draft)
            }
            trailing={
                <GroupsMatch
                    isVisible={shown.groups.length > 1}
                    match={conditions.match}
                    onSelect={match => form.setConditions(setTopMatch(conditions, match))}
                />
            }
        >
            {boxes}
            <Problem text={problemAt(form.errors, 'conditions')} />
            <AddButton
                ref={addButton}
                label="add OR group"
                // `RuleCard` stops only the pointer
                disabled={isDisabled}
                onPress={() => form.setConditions(addOrGroup(shown))}
            />
        </RuleCard>
    )
}

/** With one group, all and any are the same. The button says OR, so the second one makes it any. */
const addOrGroup = (conditions: DraftConditions) =>
    addGroup(conditions.groups.length === 1 ? setTopMatch(conditions, 'any') : conditions)

interface GroupsMatchProps {
    isVisible: boolean
    match: DraftConditions['match']
    onSelect: (match: DraftConditions['match']) => void
}

function GroupsMatch({ isVisible, match, onSelect }: GroupsMatchProps) {
    if (!isVisible) return null
    return (
        <View className="flex-row items-center gap-2">
            <Text className="text-xs text-muted-foreground">Match</Text>
            <MatchPillPair match={match} onSelect={onSelect} />
            <Text className="text-xs text-muted-foreground">groups</Text>
        </View>
    )
}
