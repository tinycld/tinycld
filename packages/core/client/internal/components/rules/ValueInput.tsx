import { RelationRecordPicker } from '@tinycld/core/client/internal/components/rules/RelationRecordPicker'
import { OptionMenu, SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import type { PickerUse } from '@tinycld/core/client/lib/automation/record-pickers'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { numberKeyboardType, parseNumberText } from '@tinycld/core/client/ui/form/number-input-text'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { useState } from 'react'
import { Platform } from 'react-native'

export interface ValueInputProps {
    field: CatalogField
    op: string
    value: unknown
    /**
     * `undefined` is no value. A number field gives a text that is no clear number as the text, and the schema of the
     * form must refuse it: without it, an optional value would be saved as empty while the field shows a text.
     */
    onChange: (v: string | number | boolean | undefined) => void
    /** Names the input for a screen reader, e.g. "Condition value". */
    accessibilityLabel?: string
    /** A number can have a fraction. */
    allowDecimal?: boolean
    /** Offers the records of a relation by name, in place of an input for the id. */
    picks?: PickerUse
    /** A choice can be taken back with "None". */
    canBeEmpty?: boolean
    isInvalid?: boolean
    /** The id of the element with the error text. */
    errorId?: string
    /** For an input that comes with a press on "add". */
    autoFocus?: boolean
}

type InputProps = Omit<ValueInputProps, 'field' | 'op' | 'picks'>

const inputClass = (isInvalid?: boolean) =>
    `flex-1 min-w-0 border rounded-lg px-2.5 py-1.5 text-sm text-foreground bg-background ${
        isInvalid ? 'border-danger' : 'border-border'
    }`

// `within_last_days` is a numeric "N days ago" value regardless of the
// field's own type (it's always a date field, but the value itself is a
// plain number of days) — so it's checked ahead of the field-type switch.
function inputKind(field: CatalogField, op: string): CatalogField['type'] | 'days' {
    if (op === 'within_last_days') return 'days'
    return field.type
}

function TextValueInput(props: InputProps) {
    const { value, onChange, accessibilityLabel, isInvalid = false, errorId, autoFocus } = props
    const touchTarget = useTouchTarget()
    return (
        <PlainInput
            value={typeof value === 'string' ? value : ''}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            {...invalidA11y(isInvalid, errorId)}
            autoFocus={autoFocus}
            className={`${inputClass(isInvalid)} ${touchTarget}`}
        />
    )
}

function NumberValueInput(props: InputProps) {
    const { value, onChange, accessibilityLabel, allowDecimal, autoFocus } = props
    const { isInvalid = false, errorId } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    // The text as typed: "1," or "1.0" would change under the cursor when the number came back as a text
    const [typed, setTyped] = useState<{ raw: string; value: number | null } | null>(null)
    const known = typeof value === 'number' ? value : null
    const stored = value === undefined || value === null ? '' : String(value)

    const handleChangeText = (raw: string) => {
        const parsed = parseNumberText(raw, { allowDecimal }, numberSigns())
        setTyped({ raw, value: parsed.value })
        onChange(parsed.value ?? (parsed.text || undefined))
    }

    return (
        <PlainInput
            // A value from elsewhere replaces the typed text
            value={typed !== null && typed.value === known ? typed.raw : stored}
            onChangeText={handleChangeText}
            accessibilityLabel={accessibilityLabel}
            {...invalidA11y(isInvalid, errorId)}
            autoFocus={autoFocus}
            keyboardType={
                allowDecimal ? numberKeyboardType({ allowDecimal }, Platform.OS) : 'numeric'
            }
            placeholderTextColor={placeholderColor}
            className={`${inputClass(isInvalid)} ${touchTarget}`}
        />
    )
}

function DateValueInput(props: InputProps) {
    const { value, onChange, accessibilityLabel, isInvalid = false, errorId, autoFocus } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    return (
        <PlainInput
            value={typeof value === 'string' ? value : ''}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            {...invalidA11y(isInvalid, errorId)}
            autoFocus={autoFocus}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={placeholderColor}
            className={`${inputClass(isInvalid)} ${touchTarget}`}
        />
    )
}

// No option of a field can have this id: the catalog has no empty option
const NONE = ''

interface ChoiceInputProps extends InputProps {
    choices: { id: string; label: string }[]
    /** Gets the id of the choice, or undefined for "None". */
    onSelect: (id: string | undefined) => void
}

function ChoiceInput({ choices, onSelect, ...props }: ChoiceInputProps) {
    const { value, accessibilityLabel = 'Value', canBeEmpty = false, isInvalid, errorId } = props
    const chosen = value === undefined ? NONE : String(value)
    const none = canBeEmpty ? [{ id: NONE, label: 'None' }] : []
    const options = [...none, ...choices].map(choice => ({
        ...choice,
        isSelected: choice.id === chosen,
    }))
    // A stored value that is no choice any more still shows
    const known = choices.find(({ id }) => id === chosen)?.label ?? chosen
    return (
        <OptionMenu
            title={accessibilityLabel}
            trigger={
                <SelectButton
                    purpose={accessibilityLabel}
                    text={known || 'Select…'}
                    isInvalid={isInvalid}
                    errorId={errorId}
                    className="min-w-0 flex-1"
                />
            }
            sections={[{ id: 'choices', options }]}
            onSelect={id => onSelect(id === NONE ? undefined : id)}
        />
    )
}

function SelectValueInput({ field, ...props }: InputProps & { field: CatalogField }) {
    const choices = (field.options ?? []).map(option => ({ id: option, label: option }))
    return <ChoiceInput {...props} choices={choices} onSelect={props.onChange} />
}

const YES_NO = [
    { id: 'true', label: 'Yes' },
    { id: 'false', label: 'No' },
]

/** Only for a param of an action: a condition on a boolean has no value. */
function BooleanValueInput(props: InputProps) {
    const { onChange } = props
    return (
        <ChoiceInput
            {...props}
            choices={YES_NO}
            onSelect={id => onChange(id === undefined ? undefined : id === 'true')}
        />
    )
}

export function ValueInput({ field, op, picks, ...input }: ValueInputProps) {
    const kind = inputKind(field, op)

    if (kind === 'days') return <NumberValueInput {...input} allowDecimal={false} />
    if (kind === 'text') return <TextValueInput {...input} />
    if (kind === 'number') return <NumberValueInput {...input} />
    if (kind === 'date') return <DateValueInput {...input} />
    if (kind === 'select') return <SelectValueInput {...input} field={field} />
    if (kind === 'relation' && picks) {
        return (
            <RelationRecordPicker
                use={picks}
                target={field.relationTarget ?? ''}
                match={field.relationMatch}
                value={typeof input.value === 'string' ? input.value : ''}
                onChange={id => input.onChange(id || undefined)}
                canBeEmpty={input.canBeEmpty}
                accessibilityLabel={input.accessibilityLabel}
                isInvalid={input.isInvalid}
                errorId={input.errorId}
            />
        )
    }
    // The id of the record, typed
    if (kind === 'relation') return <TextValueInput {...input} />
    if (kind === 'boolean') return <BooleanValueInput {...input} />
    return null
}
