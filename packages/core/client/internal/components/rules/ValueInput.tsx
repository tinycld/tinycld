import { RelationRecordPicker } from '@tinycld/core/client/internal/components/rules/RelationRecordPicker'
import { OptionMenu, SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import {
    numberKeyboardType,
    type ParsedNumberText,
    parseNumberText,
} from '@tinycld/core/client/ui/form/number-input-text'
import { Menu } from '@tinycld/core/client/ui/menu'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { ChevronDown } from 'lucide-react-native'
import { useState } from 'react'
import { Platform, Pressable, Text } from 'react-native'

export interface ValueInputProps {
    field: CatalogField
    op: string
    value: unknown
    // `undefined` means "no usable value right now" — a numeric field mid-edit
    // ("" or "-") reports it rather than storing a non-numeric string that
    // would make the condition fail closed forever.
    onChange: (v: string | number | boolean | undefined) => void
    /** Names the input for a screen reader, e.g. "Condition value". */
    accessibilityLabel?: string
    /** A number can have a fraction. */
    allowDecimal?: boolean
    /** Offers the records of a relation by name, in place of an input for the id. */
    picksRecord?: boolean
    isInvalid?: boolean
    /** For an input that comes with a press on "add". */
    autoFocus?: boolean
}

type InputProps = Omit<ValueInputProps, 'field' | 'op' | 'picksRecord'>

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
    const { value, onChange, accessibilityLabel, isInvalid, autoFocus } = props
    const touchTarget = useTouchTarget()
    return (
        <PlainInput
            value={typeof value === 'string' ? value : ''}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            autoFocus={autoFocus}
            className={`${inputClass(isInvalid)} ${touchTarget}`}
        />
    )
}

function NumberValueInput(props: InputProps) {
    const { value, onChange, accessibilityLabel, allowDecimal, isInvalid, autoFocus } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    // While typing, "", "-" and "1." are legitimate intermediate states that a
    // number does not hold. They stay local: propagating them would store a
    // non-numeric value in the condition, and the engine's numeric operators
    // fail closed on anything that is no number — so the rule would silently
    // never match again.
    const [typed, setTyped] = useState<ParsedNumberText | null>(null)
    const known = typeof value === 'number' ? value : null
    const stored = known === null ? '' : String(known)

    const handleChangeText = (raw: string) => {
        const parsed = parseNumberText(raw, { allowDecimal })
        if (parsed === null) return
        setTyped(parsed)
        onChange(parsed.value ?? undefined)
    }

    return (
        <PlainInput
            // A value from elsewhere replaces the typed text
            value={typed !== null && typed.value === known ? typed.text : stored}
            onChangeText={handleChangeText}
            accessibilityLabel={accessibilityLabel}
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
    const { value, onChange, accessibilityLabel, isInvalid, autoFocus } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    return (
        <PlainInput
            value={typeof value === 'string' ? value : ''}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            autoFocus={autoFocus}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={placeholderColor}
            className={`${inputClass(isInvalid)} ${touchTarget}`}
        />
    )
}

function SelectValueInput(props: InputProps & { field: CatalogField }) {
    const { field, value, onChange, accessibilityLabel = 'Condition value', isInvalid } = props
    const mutedColor = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    const options = field.options ?? []
    const selectedLabel = typeof value === 'string' && value ? value : 'Select…'
    const items = options.map(option => (
        <Menu.Item
            key={option}
            label={option}
            isSelected={value === option}
            onSelect={() => onChange(option)}
        />
    ))

    return (
        <Menu
            trigger={
                <Pressable
                    accessibilityLabel={accessibilityLabel}
                    className={`flex-row items-center justify-between ${inputClass(isInvalid)} ${touchTarget}`}
                >
                    <Text className="min-w-0 shrink text-sm text-foreground" numberOfLines={1}>
                        {selectedLabel}
                    </Text>
                    <ChevronDown size={14} color={mutedColor} />
                </Pressable>
            }
            placement="bottom-start"
        >
            {items}
        </Menu>
    )
}

const YES_NO = { true: 'Yes', false: 'No' } as const

/** Only for a param of an action: a condition on a boolean has no value. */
function BooleanValueInput(props: InputProps) {
    const { value, onChange, accessibilityLabel = 'Value', isInvalid } = props
    const chosen = value === undefined ? undefined : String(value)
    const options = Object.entries(YES_NO).map(([id, label]) => ({
        id,
        label,
        isSelected: id === chosen,
    }))
    const text = options.find(({ isSelected }) => isSelected)?.label ?? 'Select…'
    return (
        <OptionMenu
            title={accessibilityLabel}
            trigger={
                <SelectButton
                    purpose={accessibilityLabel}
                    text={text}
                    isInvalid={isInvalid}
                    className="flex-1"
                />
            }
            sections={[{ id: 'choices', options }]}
            onSelect={id => onChange(id === 'true')}
        />
    )
}

export function ValueInput({ field, op, picksRecord = false, ...input }: ValueInputProps) {
    const kind = inputKind(field, op)

    if (kind === 'days') return <NumberValueInput {...input} allowDecimal={false} />
    if (kind === 'text') return <TextValueInput {...input} />
    if (kind === 'number') return <NumberValueInput {...input} />
    if (kind === 'date') return <DateValueInput {...input} />
    if (kind === 'select') return <SelectValueInput {...input} field={field} />
    if (kind === 'relation' && picksRecord) {
        return (
            <RelationRecordPicker
                target={field.relationTarget ?? ''}
                match={field.relationMatch}
                value={typeof input.value === 'string' ? input.value : ''}
                onChange={input.onChange}
                accessibilityLabel={input.accessibilityLabel}
                isInvalid={input.isInvalid}
            />
        )
    }
    // The id of the record, typed
    if (kind === 'relation') return <TextValueInput {...input} />
    if (kind === 'boolean') return <BooleanValueInput {...input} />
    return null
}
