import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    OptionMenu,
    Problem,
    problemAt,
    type RemovalFocus,
    SelectButton,
    useFocusTarget,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import { ValueInput } from '@tinycld/core/client/internal/components/rules/ValueInput'
import {
    type ConditionPatch,
    type DraftCondition,
    operatorLabel,
    operatorsForField,
    patchForOp,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { NO_VALUE_OPS } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { ConditionOp } from '@tinycld/core/shared/lib/automation/types'
import { Trash2 } from 'lucide-react-native'
import { useId } from 'react'
import { View } from 'react-native'

interface ConditionRowProps {
    condition: DraftCondition
    fields: CatalogField[]
    /** The errors of the form, and the path of this condition in it. */
    errors: object
    path: string
    onChange: (patch: ConditionPatch) => void
    /** Not for the row that is ready before the draft has a condition: there is nothing to remove. */
    onRemove?: () => void
    focus: RemovalFocus
}

export function ConditionRow(props: ConditionRowProps) {
    const { condition, fields, errors, path, onChange, onRemove, focus } = props
    const field = fields.find(({ key }) => key === condition.field)
    const problems = {
        field: problemAt(errors, `${path}.field`),
        op: problemAt(errors, `${path}.op`),
        value: problemAt(errors, `${path}.value`),
    }
    const errorId = useId()
    return (
        <View className="gap-1" testID="condition-row">
            <View className="flex-row items-center gap-1">
                <View className="min-w-0 flex-1 flex-row flex-wrap gap-2">
                    <FieldMenu
                        condition={condition}
                        fields={fields}
                        isInvalid={problems.field !== undefined}
                        errorId={errorId}
                        onChange={onChange}
                    />
                    <OperatorMenu
                        condition={condition}
                        field={field}
                        isInvalid={problems.op !== undefined}
                        errorId={errorId}
                        onChange={onChange}
                    />
                    <ConditionValue
                        // A typed text that is no number must not stay for another field
                        key={condition.field}
                        condition={condition}
                        field={field}
                        isInvalid={problems.value !== undefined}
                        errorId={errorId}
                        onChange={onChange}
                    />
                </View>
                <RemoveCondition
                    label={field ? `Remove the condition on ${field.label}` : 'Remove condition'}
                    uid={condition.uid}
                    focus={focus}
                    onRemove={onRemove}
                />
            </View>
            <Problem text={problems.field ?? problems.op ?? problems.value} id={errorId} />
        </View>
    )
}

interface PartProps {
    condition: DraftCondition
    isInvalid: boolean
    errorId: string
    onChange: (patch: ConditionPatch) => void
}

// Two of the three parts are beside each other on a phone
const PART = 'flex-1 min-w-[120px]'

function FieldMenu(props: PartProps & { fields: CatalogField[] }) {
    const { condition, fields, isInvalid, errorId, onChange } = props
    const options = fields.map(({ key, label }) => ({
        id: key,
        label,
        testID: `condition-field-option-${key}`,
        isSelected: key === condition.field,
    }))
    const select = (key: string) => {
        // The same choice is a way to close the menu, and must not clear the value
        if (key === condition.field) return
        const field = fields.find(item => item.key === key)
        const op = field ? (operatorsForField(field)[0] ?? '') : ''
        onChange({ field: key, op, value: undefined })
    }
    const chosen = options.find(({ isSelected }) => isSelected)?.label ?? condition.field
    return (
        <OptionMenu
            title="Field"
            trigger={
                <SelectButton
                    purpose="Field"
                    text={chosen || 'Field…'}
                    isInvalid={isInvalid}
                    errorId={errorId}
                    className={PART}
                />
            }
            sections={[{ id: 'fields', options }]}
            onSelect={select}
        />
    )
}

function OperatorMenu(props: PartProps & { field: CatalogField | undefined }) {
    const { condition, field, isInvalid, errorId, onChange } = props
    const ops = field ? operatorsForField(field) : []
    const options = ops.map(op => ({
        id: op,
        label: operatorLabel(op),
        isSelected: op === condition.op,
    }))
    // Its menu would be empty
    const isDisabled = ops.length === 0
    return (
        <OptionMenu
            title="Operator"
            trigger={
                <SelectButton
                    purpose="Operator"
                    text={condition.op ? operatorLabel(condition.op) : 'Operator…'}
                    isInvalid={isInvalid}
                    errorId={errorId}
                    disabled={isDisabled}
                    className={`${PART} ${isDisabled ? 'opacity-40' : ''}`}
                />
            }
            sections={[{ id: 'operators', options }]}
            onSelect={op => onChange(patchForOp(condition, op))}
        />
    )
}

function ConditionValue(props: PartProps & { field: CatalogField | undefined }) {
    const { condition, field, isInvalid, errorId, onChange } = props
    const { op, value } = condition
    if (!field || op === '' || NO_VALUE_OPS.has(op as ConditionOp)) return null
    return (
        <View className={`${PART} flex-row`}>
            <ValueInput
                field={field}
                op={op}
                value={value}
                onChange={next => onChange({ value: next })}
                accessibilityLabel="Condition value"
                allowDecimal
                picks="condition"
                isInvalid={isInvalid}
                errorId={errorId}
            />
        </View>
    )
}

interface RemoveConditionProps {
    label: string
    uid: string
    focus: RemovalFocus
    onRemove: (() => void) | undefined
}

function RemoveCondition({ label, uid, focus, onRemove }: RemoveConditionProps) {
    const button = useFocusTarget(focus, uid)
    if (!onRemove) return null
    return <RowAction ref={button} label={label} icon={Trash2} onPress={onRemove} />
}
