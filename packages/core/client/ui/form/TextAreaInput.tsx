import { describedBy, invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useCoveredInputProps } from '@tinycld/core/client/ui/overlay/covered'
import { autoFocusDataSet } from '@tinycld/core/client/ui/overlay/focus'
import { type ComponentType, useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import type { TextInputProps as RNTextInputProps, TextInputInstance } from 'react-native'
import { TextInput as RNTextInput, Text, View, type ViewProps } from 'react-native'
import { FieldError } from './FieldError'
import { LiveNoteText } from './LiveNote'
import { useFieldFocus } from './use-field-focus'
import { useController } from './use-form'
import { useInputNote } from './use-input-note'

function LabelRow({
    label,
    icon: Icon,
}: {
    label: string | undefined
    icon?: ComponentType<{ size: number; color: string }>
}) {
    const mutedColor = useThemeColor('muted-foreground')
    if (!label) return null
    if (!Icon) {
        return <Text className="text-sm font-semibold text-foreground">{label}</Text>
    }
    return (
        <View className="flex-row gap-2 items-center">
            <Icon size={16} color={mutedColor} />
            <Text className="text-sm font-semibold text-foreground shrink min-w-0">{label}</Text>
        </View>
    )
}

export type TextAreaInputProps<T extends FieldValues = Record<string, unknown>> = Omit<
    RNTextInputProps,
    | 'value'
    | 'onChangeText'
    | 'onBlur'
    | 'className'
    | 'style'
    | 'placeholderTextColor'
    | 'defaultValue'
    | 'multiline'
> & {
    name: Path<T>
    control: Control<T>
    label?: string
    labelIcon?: ComponentType<{ size: number; color: string }>
    hint?: string
    /** The caller renders the error itself (a form cell does), so the input only colours its border. */
    hideError?: boolean
    /** With `hideError`: the id of the element with the error, for a screen reader. */
    errorId?: string
    numberOfLines?: number
    wrapperProps?: ViewProps
    /** Called with the new text after the form has it, as in TextInput. */
    onValueChange?: (value: string) => void
}

export function TextAreaInput<T extends FieldValues = Record<string, unknown>>(
    props: TextAreaInputProps<T>
) {
    const {
        label,
        labelIcon: LabelIcon,
        hint,
        hideError = false,
        errorId,
        name,
        control,
        numberOfLines = 4,
        wrapperProps = {},
        onValueChange,
        testID,
        accessibilityLabel,
        ...inputProps
    } = props

    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const ref = useFieldFocus<TextInputInstance>(field, {
        isEditable: inputProps.editable !== false,
    })

    const placeholderColor = useThemeColor('field-placeholder')
    const focusProps = useCoveredInputProps(inputProps)

    const { note, noteId } = useInputNote({
        name,
        label: accessibilityLabel ?? label,
        control,
        value: field.value,
        kind: 'text',
        hideError,
    })
    const ownErrorId = useId()
    const hasError = !!error

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            <LabelRow label={label} icon={LabelIcon} />
            <RNTextInput
                // Spread before the owned props for the same reason as TextInput.
                {...inputProps}
                {...focusProps}
                disableFullscreenUI
                ref={ref}
                dataSet={autoFocusDataSet({ ...inputProps, ...focusProps })}
                multiline
                numberOfLines={numberOfLines}
                value={field.value || ''}
                onChangeText={value => {
                    field.onChange(value)
                    onValueChange?.(value)
                }}
                onBlur={field.onBlur}
                accessibilityLabel={accessibilityLabel ?? label}
                {...invalidA11y(
                    hasError,
                    describedBy(hasError && !hideError ? ownErrorId : errorId, noteId)
                )}
                testID={testID ?? name}
                placeholderTextColor={placeholderColor}
                textAlignVertical="top"
                className={`border rounded-lg px-3 py-2.5 text-base text-foreground bg-background ${hasError ? 'border-danger' : 'border-border'}`}
                style={{ minHeight: numberOfLines * 24 }}
            />
            {hint && !hasError ? (
                <Text className="text-xs text-muted-foreground">{hint}</Text>
            ) : null}
            <LiveNoteText {...note} testID={`${testID ?? name}-note`} className="" />
            <FieldError message={hideError ? undefined : error?.message} id={ownErrorId} />
        </View>
    )
}
