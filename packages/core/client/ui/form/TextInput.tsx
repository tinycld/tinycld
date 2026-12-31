import { describedBy, invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useCoveredInputProps } from '@tinycld/core/client/ui/overlay/covered'
import { autoFocusDataSet } from '@tinycld/core/client/ui/overlay/focus'
import { type ComponentType, type ReactNode, type Ref, useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import type { TextInputProps as RNTextInputProps, TextInputInstance } from 'react-native'
import { TextInput as RNTextInput, Text, View, type ViewProps } from 'react-native'
import { FieldError } from './FieldError'
import { iosInputCenteringStyle } from './ios-input-style'
import { LiveNoteText } from './LiveNote'
import { PasswordRevealButton, usePasswordReveal } from './PasswordRevealButton'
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

// The component owns the form binding and the field's look, so those RN props
// are not accepted rather than accepted and ignored.
export type TextInputProps<T extends FieldValues = Record<string, unknown>> = Omit<
    RNTextInputProps,
    | 'value'
    | 'onChangeText'
    | 'onBlur'
    | 'className'
    | 'style'
    | 'placeholderTextColor'
    | 'defaultValue'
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
    /** The id of a note that the caller shows beside the error, for a screen reader. */
    noteId?: string
    wrapperProps?: ViewProps
    addon?: ReactNode
    onBlur?: () => void
    // Optional side-effect fired with the new value on each keystroke, in
    // addition to RHF's own field.onChange. Lets a form derive a sibling field
    // (e.g. slug from name) in the change event instead of a syncing useEffect.
    onValueChange?: (value: string) => void
    /** The input element, for a caller that moves focus to it (a table after a row action). */
    inputRef?: Ref<TextInputInstance>
}

export function TextInput<T extends FieldValues = Record<string, unknown>>(
    props: TextInputProps<T>
) {
    const {
        label,
        labelIcon: LabelIcon,
        hint,
        hideError = false,
        errorId,
        noteId,
        name,
        control,
        wrapperProps = {},
        addon,
        onBlur: onBlurProp,
        onValueChange,
        testID,
        accessibilityLabel,
        inputRef,
        ...inputProps
    } = props
    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const ref = useFieldFocus(field, {
        callerRef: inputRef,
        isEditable: inputProps.editable !== false,
    })

    const placeholderColor = useThemeColor('field-placeholder')
    const focusProps = useCoveredInputProps(inputProps)
    const isSecret = !!inputProps.secureTextEntry
    const reveal = usePasswordReveal(isSecret)
    const { note, noteId: shownNoteId } = useInputNote({
        name,
        label: accessibilityLabel ?? label,
        control,
        value: field.value,
        // The note must not show a secret that the input hides
        kind: isSecret ? 'custom' : 'text',
        hideError,
        noteId,
    })

    const hasError = !!error
    const ownErrorId = useId()
    const borderClass = hasError ? 'border-danger' : 'border-border'
    const revealPadding = reveal.isSecret ? 'pr-10' : ''

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            <LabelRow label={label} icon={LabelIcon} />
            <View className="flex-row gap-2 items-center">
                <View className="flex-1 min-w-0">
                    <RNTextInput
                        // Every React Native prop the caller passes reaches the input
                        // (autofill hints, onSubmitEditing, …). The props below come
                        // after the spread because the form binding and the field's
                        // look belong to this component.
                        {...inputProps}
                        {...focusProps}
                        disableFullscreenUI
                        ref={ref}
                        dataSet={autoFocusDataSet({ ...inputProps, ...focusProps })}
                        secureTextEntry={reveal.secureTextEntry}
                        // Of the caller: a form says there what its secret is
                        textContentType={inputProps.textContentType}
                        value={field.value || ''}
                        onChangeText={value => {
                            field.onChange(value)
                            onValueChange?.(value)
                        }}
                        onBlur={() => {
                            field.onBlur()
                            onBlurProp?.()
                        }}
                        accessibilityLabel={accessibilityLabel ?? label}
                        {...invalidA11y(
                            hasError,
                            describedBy(hasError && !hideError ? ownErrorId : errorId, shownNoteId)
                        )}
                        testID={testID ?? name}
                        placeholderTextColor={placeholderColor}
                        className={`border rounded-lg px-3 py-2.5 text-base text-foreground bg-background ${borderClass} ${revealPadding}`}
                        style={iosInputCenteringStyle(16)}
                    />
                    <PasswordRevealButton reveal={reveal} testID={`${testID ?? name}-reveal`} />
                </View>
                {addon}
            </View>
            {hint && !hasError ? (
                <Text className="text-xs text-muted-foreground">{hint}</Text>
            ) : null}
            <LiveNoteText {...note} testID={`${testID ?? name}-note`} className="" />
            <FieldError message={hideError ? undefined : error?.message} id={ownErrorId} />
        </View>
    )
}
