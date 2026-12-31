import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { describedBy, invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Pressable, Text, View, type ViewInstance, type ViewProps } from 'react-native'
import { FieldError } from './FieldError'
import { LiveNoteText } from './LiveNote'
import { useFieldFocus } from './use-field-focus'
import { useController } from './use-form'
import { useInputNote } from './use-input-note'

export type SelectOption = {
    label: string
    value: string
    /**
     * Levels of leading space in a select's menu row, to show a hierarchy.
     * Menu only, never the trigger: a chosen value sits at the same inset as
     * every other. ButtonGroup and MultiSelectInput ignore it.
     */
    indent?: number
    /**
     * The heading this option sits under in a select's menu, for options that
     * come in groups. Menu only; ButtonGroup and MultiSelectInput ignore it.
     */
    section?: string
}

export type ButtonGroupProps<T extends FieldValues = Record<string, unknown>> = {
    name: Path<T>
    control: Control<T>
    label: string
    /** Keeps `label` as the group's accessible name but does not draw it, as in a table cell under its header. */
    hideLabel?: boolean
    options: SelectOption[]
    hint?: string
    /** The caller renders the error itself (a form cell does), so the input only colours its border. */
    hideError?: boolean
    /** With `hideError`: the id of the element with the error, for a screen reader. */
    errorId?: string
    /** The id of a note that the caller shows beside the error, for a screen reader. */
    noteId?: string
    horizontal?: boolean
    disabled?: boolean
    /**
     * `lg` makes each option 44 px high, a touch target for a choice that a phone user taps.
     * Unlike Button `lg` (min-h-10, 40 px), which is a button, this is a choice among options.
     */
    size?: 'md' | 'lg'
    /** Called after the form value changes to a different option, so a caller can clear dependent fields in the change event itself. */
    onValueChange?: (value: string) => void
    wrapperProps?: ViewProps
    /** Called when an option takes focus (a table notes which row the keyboard is in). */
    onFocus?: () => void
    /** Called when an option loses focus (a table forgets the row the keyboard left). */
    onBlur?: () => void
}

const SIZE_CLASSES = {
    md: { option: '', text: 'text-sm' },
    lg: { option: 'min-h-11 justify-center', text: 'text-base' },
} as const

export function ButtonGroup<T extends FieldValues = Record<string, unknown>>({
    name,
    control,
    label,
    hideLabel = false,
    options,
    hint,
    hideError = false,
    errorId,
    noteId,
    horizontal = false,
    disabled = false,
    size = 'md',
    onValueChange,
    wrapperProps = {},
    onFocus,
    onBlur,
}: ButtonGroupProps<T>) {
    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const focusRef = useFieldFocus<ViewInstance>(field)
    const focused = options.find(option => option.value === field.value) ?? options[0]

    const { note, noteId: shownNoteId } = useInputNote({
        name,
        label,
        control,
        value: field.value,
        kind: 'select',
        options,
        hideError,
        noteId,
    })
    const ownErrorId = useId()
    const hasError = !!error
    const sizeClasses = SIZE_CLASSES[size]

    const choose = (value: string) => {
        const changed = field.value !== value
        field.onChange(value)
        if (changed) onValueChange?.(value)
    }

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            {label && !hideLabel ? (
                <Text className="text-sm font-semibold text-foreground">{label}</Text>
            ) : null}
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel={label}
                {...invalidA11y(
                    hasError,
                    describedBy(hasError && !hideError ? ownErrorId : errorId, shownNoteId)
                )}
                className={horizontal ? 'flex-row gap-2 flex-wrap' : 'flex-col gap-1'}
            >
                {options.map(option => {
                    const isSelected = field.value === option.value
                    return (
                        <Pressable
                            key={option.value}
                            ref={option === focused ? focusRef : undefined}
                            accessibilityLabel={option.label}
                            onPress={() => choose(option.value)}
                            onKeyDown={pressOnSpace}
                            onFocus={onFocus}
                            onBlur={onBlur}
                            disabled={disabled}
                            accessibilityRole="radio"
                            // A radio's state is "checked"; ARIA ignores aria-selected
                            // on it, so a reader would call every option unchecked.
                            accessibilityState={{ checked: isSelected, disabled }}
                            aria-checked={isSelected}
                            aria-disabled={disabled}
                            className={`border rounded-lg py-2 px-4 items-center ${sizeClasses.option} ${isSelected ? 'border-primary bg-primary' : 'border-border bg-transparent'}`}
                            style={{
                                flex: horizontal ? 1 : undefined,
                                minWidth: horizontal ? 80 : undefined,
                            }}
                        >
                            <Text
                                className={`${sizeClasses.text} font-medium ${isSelected ? 'text-primary-foreground' : 'text-foreground'}`}
                            >
                                {option.label}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>
            {hint && !hasError ? (
                <Text className="text-xs text-muted-foreground">{hint}</Text>
            ) : null}
            <LiveNoteText {...note} testID={`${name}-note`} className="" />
            <FieldError message={hideError ? undefined : error?.message} id={ownErrorId} />
        </View>
    )
}
