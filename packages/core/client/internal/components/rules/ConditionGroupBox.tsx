import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { ConditionRow } from '@tinycld/core/client/internal/components/rules/ConditionRow'
import { MatchPillPair } from '@tinycld/core/client/internal/components/rules/MatchPillPair'
import {
    AddButton,
    Problem,
    problemAt,
    type RemovalFocus,
    useFocusTarget,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import {
    addCondition,
    type DraftConditions,
    type DraftGroup,
    removeCondition,
    removeGroup,
    setGroupMatch,
    updateCondition,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { Trash2 } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface ConditionGroupBoxProps {
    /** With this group in it. */
    conditions: DraftConditions
    group: DraftGroup
    index: number
    fields: CatalogField[]
    errors: object
    onChange: (conditions: DraftConditions) => void
    /** False for the group that is ready before the draft has one. */
    canRemove: boolean
    focus: RemovalFocus
}

export function ConditionGroupBox(props: ConditionGroupBoxProps) {
    const { conditions, group, index, fields, errors, onChange, canRemove, focus } = props
    const path = `conditions.groups.${index}`
    const removeRow = (uid: string) => {
        const all = conditions.groups.flatMap(item => item.conditions)
        focus.leave(all, uid)
        onChange(removeCondition(conditions, uid))
    }
    const rows = group.conditions.map((condition, place) => (
        <ConditionRow
            // Not the place: an open menu would go to the row that takes the place of a removed one
            key={condition.uid}
            condition={condition}
            fields={fields}
            errors={errors}
            path={`${path}.conditions.${place}`}
            onChange={patch => onChange(updateCondition(conditions, condition.uid, patch))}
            onRemove={canRemove ? () => removeRow(condition.uid) : undefined}
            focus={focus}
        />
    ))
    return (
        <View className="gap-2.5 rounded-lg border border-border p-3" testID="condition-group">
            <GroupHeader
                isVisible={canRemove}
                group={group}
                name={`Remove group ${index + 1}`}
                onMatch={match => onChange(setGroupMatch(conditions, group.uid, match))}
                onRemove={() => {
                    focus.leave(conditions.groups, group.uid)
                    onChange(removeGroup(conditions, group.uid))
                }}
                focus={focus}
            />
            {rows}
            <Problem text={problemAt(errors, `${path}.conditions`)} />
            <AddButton
                label="add condition"
                onPress={() => onChange(addCondition(conditions, group.uid))}
            />
        </View>
    )
}

interface GroupHeaderProps {
    isVisible: boolean
    group: DraftGroup
    name: string
    onMatch: (match: DraftGroup['match']) => void
    onRemove: () => void
    focus: RemovalFocus
}

function GroupHeader({ isVisible, group, name, onMatch, onRemove, focus }: GroupHeaderProps) {
    const button = useFocusTarget(focus, group.uid)
    if (!isVisible) return null
    return (
        <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-2">
                <Text className="text-xs text-muted-foreground">Match</Text>
                <MatchPillPair match={group.match} onSelect={onMatch} />
                <Text className="text-xs text-muted-foreground">conditions</Text>
            </View>
            <RowAction ref={button} label={name} icon={Trash2} onPress={onRemove} />
        </View>
    )
}
