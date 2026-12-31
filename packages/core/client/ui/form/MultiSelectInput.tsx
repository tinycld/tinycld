import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { describedBy, groupA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Check } from 'lucide-react-native'
import { type Ref, useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Pressable, Text, View, type ViewInstance, type ViewProps } from 'react-native'
import type { SelectOption } from './ButtonGroup'
import { FieldError } from './FieldError'
import { LiveNoteText } from './LiveNote'
import { useFieldFocus } from './use-field-focus'
import { useController } from './use-form'
import { useInputNote } from './use-input-note'

export type MultiSelectInputProps<T extends FieldValues = Record<string, unknown>> = {
    name: Path<T>
    control: Control<T>
    label: string
    options: SelectOption[]
    hint?: string
    emptyText?: string
    wrapperProps?: ViewProps
}

// Keeps the stored order equal to the options' order, so the same choice
// always saves the same array.
export function toggled(options: SelectOption[], current: string[], value: string) {
    const next = new Set(current)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    const offered = options.map(o => o.value)
    // A stored value that is no option has no checkbox, so a toggle must not remove it
    const others = [...next].filter(v => !offered.includes(v))
    return [...offered.filter(v => next.has(v)), ...others]
}

export function MultiSelectInput<T extends FieldValues = Record<string, unknown>>({
    name,
    control,
    label,
    options,
    hint,
    emptyText,
    wrapperProps = {},
}: MultiSelectInputProps<T>) {
    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const focusRef = useFieldFocus<ViewInstance>(field)
    const { note, noteId } = useInputNote({
        name,
        label,
        control,
        value: field.value,
        kind: 'select',
        options,
        hideError: false,
    })
    const errorId = useId()
    const selected: string[] = Array.isArray(field.value) ? field.value : []
    const onToggle = (value: string) => field.onChange(toggled(options, selected, value))

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            <Text className="text-sm font-semibold text-foreground">{label}</Text>
            <View
                {...groupA11y(label, !!error, describedBy(error ? errorId : undefined, noteId))}
                className="flex-col gap-1"
            >
                {options.map((option, index) => (
                    <MultiSelectRow
                        key={option.value}
                        ref={index === 0 ? focusRef : undefined}
                        label={option.label}
                        isChecked={selected.includes(option.value)}
                        onPress={() => onToggle(option.value)}
                    />
                ))}
            </View>
            <HintText isVisible={options.length === 0 && !!emptyText} text={emptyText ?? ''} />
            <HintText isVisible={!!hint && !error} text={hint ?? ''} />
            <LiveNoteText {...note} testID={`${name}-note`} className="" />
            <FieldError message={error?.message} id={errorId} />
        </View>
    )
}

function MultiSelectRow({
    ref,
    label,
    isChecked,
    onPress,
}: {
    ref?: Ref<ViewInstance>
    label: string
    isChecked: boolean
    onPress: () => void
}) {
    const primaryFg = useThemeColor('primary-foreground')
    const boxClass = isChecked ? 'border-primary bg-primary' : 'border-border bg-transparent'
    return (
        <Pressable
            ref={ref}
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked: isChecked }}
            aria-checked={isChecked}
            onPress={onPress}
            onKeyDown={pressOnSpace}
            className="flex-row items-center gap-2 py-1.5"
        >
            <View className={`w-4 h-4 rounded border items-center justify-center ${boxClass}`}>
                <CheckMark isVisible={isChecked} color={primaryFg} />
            </View>
            <Text className="shrink min-w-0 text-sm text-foreground">{label}</Text>
        </Pressable>
    )
}

function CheckMark({ isVisible, color }: { isVisible: boolean; color: string }) {
    if (!isVisible) return null
    return <Check size={12} color={color} strokeWidth={3} />
}

function HintText({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">{text}</Text>
}
