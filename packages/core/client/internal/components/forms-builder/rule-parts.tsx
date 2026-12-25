import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useFormErrors } from '@tinycld/core/client/ui/form'
import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import {
    numberKeyboardType,
    type ParsedNumberText,
    parseNumberText,
} from '@tinycld/core/client/ui/form/number-input-text'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { DraftDefinition } from '@tinycld/core/shared/internal/lib/forms/builder'
import type { SelectOption } from '@tinycld/core/shared/lib/forms/definition'
import { type FormHostDef, findBuiltin } from '@tinycld/core/shared/lib/forms/host'
import { X } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { type Control, type FieldErrors, get } from 'react-hook-form'
import { Platform, Pressable, type PressableProps, Text, View } from 'react-native'
import { firstMessage } from './editor-errors'

export type DraftRule = NonNullable<DraftDefinition['rules']>[number]
export type DraftCondition = DraftRule['when'][number]
export type DraftAction = DraftRule['actions'][number]

export const RULE_INPUT_CLASS =
    'border rounded-lg px-2.5 py-1.5 text-sm text-foreground bg-background border-border min-w-[120px]'

/** A custom select's options; any other field has none to offer. */
export function optionsOf(draft: DraftDefinition, key: string): SelectOption[] {
    const field = draft.fields.find(f => f.key === key)
    return field && 'options' in field ? field.options : []
}

/** Whether the field holds a list of values (a multiple select or user field). */
export function isMultipleField(draft: DraftDefinition, host: FormHostDef, key: string): boolean {
    const field = draft.fields.find(f => f.key === key)
    if (!field) return false
    if (field.kind === 'builtin') return findBuiltin(host, key)?.multiple === true
    return 'multiple' in field && field.multiple === true
}

export { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'

export interface Choice {
    id: string
    label: string
}

interface ChoiceChipsProps {
    choices: Choice[]
    selected: string[]
    onToggle: (id: string) => void
    /** Several may be on at once (a checkbox each) rather than one (a radio each). */
    isMultiple?: boolean
    testID: string
}

/** Inline choices for a value: each chip's test id is `${testID}-${id}`. */
export function ChoiceChips({
    choices,
    selected,
    onToggle,
    isMultiple = false,
    testID,
}: ChoiceChipsProps) {
    const finger = useFingerTarget()
    const chips = choices.map(choice => {
        const isOn = selected.includes(choice.id)
        const onPress = () => onToggle(choice.id)
        // Space on the chosen radio changes nothing; a press would start its value again.
        const onKeyDown: PressableProps['onKeyDown'] = event =>
            pressOnSpace(event, () => {
                if (isMultiple || !isOn) onPress()
            })
        return (
            <Pressable
                key={choice.id}
                onPress={onPress}
                onKeyDown={onKeyDown}
                {...choiceA11y(isMultiple ? 'checkbox' : 'radio', isOn)}
                className={`rounded-md px-2 py-1 border ${finger} ${isOn ? 'border-primary bg-muted' : 'border-border'}`}
                testID={`${testID}-${choice.id}`}
            >
                <Text className="text-foreground text-sm">{choice.label}</Text>
            </Pressable>
        )
    })
    return <View className="flex-row flex-wrap gap-1">{chips}</View>
}

export function RemoveButton({
    label,
    onPress,
    testID,
}: {
    label: string
    onPress: () => void
    testID: string
}) {
    const fg = useThemeColor('foreground')
    const finger = useFingerTarget()
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={label}
            testID={testID}
            className={`p-1 ${finger}`}
        >
            <X size={14} color={fg} />
        </Pressable>
    )
}

interface InlineErrorProps {
    control: Control<DraftDefinition>
    /** Dot path of the value the message is about. */
    name: string
    testID: string
}

// It takes all errors: the part of one value stays the same object, so compiled code would keep its old text
const messageAt = (errors: FieldErrors<DraftDefinition>, name: string) =>
    firstMessage(get(errors, name))

/** The editor's error for one value, under the input that holds it. */
export function InlineError({ control, name, testID }: InlineErrorProps) {
    const message = messageAt(useFormErrors({ control }), name)
    if (!message) return null
    return (
        <Text className="w-full text-xs text-danger" accessibilityRole="alert" testID={testID}>
            {message}
        </Text>
    )
}

interface TypedNumberProps<T> {
    value: T
    onChange: (value: T) => void
    onBlur?: () => void
    label: string
    placeholder?: string
    /** Accepts a fraction. */
    allowDecimal?: boolean
    className?: string
    testID: string
}

const textOf = (value: number | string | null) =>
    value === null || Number.isNaN(value) ? '' : String(value)

/** `toDraft` gives what the draft holds for a typed text. It must never hide a text that is no number. */
function TypedNumber<T extends number | string | null>({
    value,
    toDraft,
    onChange,
    onBlur,
    label,
    placeholder,
    allowDecimal = true,
    className = RULE_INPUT_CLASS,
    testID,
}: TypedNumberProps<T> & { toDraft: (parsed: ParsedNumberText) => T }) {
    const placeholderColor = useThemeColor('field-placeholder')
    // The typed text is local, so "1.0" does not change under the cursor when the number comes back
    const [typed, setTyped] = useState<{ raw: string; value: T } | null>(null)
    // A reset or a reload replaces the value under the text: then show the value,
    // so the input never shows a number the draft does not hold.
    const shown = typed !== null && Object.is(typed.value, value) ? typed.raw : textOf(value)
    const change = (raw: string) => {
        const next = toDraft(parseNumberText(raw, { allowDecimal }, numberSigns()))
        setTyped({ raw, value: next })
        onChange(next)
    }
    return (
        <PlainInput
            value={shown}
            onChangeText={change}
            onBlur={onBlur}
            keyboardType={numberKeyboardType({ allowDecimal }, Platform.OS)}
            placeholder={placeholder}
            placeholderTextColor={placeholderColor}
            className={className}
            accessibilityLabel={label}
            testID={testID}
        />
    )
}

const numberOrText = ({ value, text }: ParsedNumberText) => value ?? (text || null)

/** A typed number, or null for none. A text that is no number stays in the draft, and the schema of the editor refuses it. */
export function NumberText(props: TypedNumberProps<number | string | null>) {
    return <TypedNumber {...props} toDraft={numberOrText} />
}

const numberOrNaN = ({ value, text }: ParsedNumberText) => value ?? (text === '' ? 0 : Number.NaN)

/**
 * Checks a value again when its inputs come back, such as after a change of tab. The draft has NaN for a text that is no
 * number, so the input is empty, and only the message says why a save fails.
 */
export function useCheckOnReturn(isWrong: boolean, check: (() => void) | undefined) {
    const first = useRef({ isWrong, check })
    useEffect(() => {
        if (first.current.isWrong) first.current.check?.()
    }, [])
}

/**
 * For a place that holds only a number. An empty text is 0. A text that is no number is NaN, which the schema of the
 * editor refuses.
 */
export function PlainNumberText(props: TypedNumberProps<number>) {
    useCheckOnReturn(Number.isNaN(props.value), props.onBlur)
    return <TypedNumber {...props} toDraft={numberOrNaN} />
}

/** A label over a value that cannot be edited here, such as a key or a kind. */
export function ReadOnlyRow({
    label,
    value,
    testID,
}: {
    label: string
    value: string
    testID: string
}) {
    return (
        <View className="mb-3" testID={testID}>
            <Text className="text-sm font-semibold text-foreground">{label}</Text>
            <Text className="text-muted-foreground">{value}</Text>
        </View>
    )
}
