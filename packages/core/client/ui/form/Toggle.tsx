import { describedBy, invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { Switch } from '@tinycld/core/client/ui/switch'
import { useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Text, View, type ViewInstance, type ViewProps } from 'react-native'
import { FieldError } from './FieldError'
import { LiveNoteText } from './LiveNote'
import { useFieldFocus } from './use-field-focus'
import { useController } from './use-form'
import { useInputNote } from './use-input-note'

export type ToggleProps<T extends FieldValues = Record<string, unknown>> = {
    name: Path<T>
    control: Control<T>
    label: string
    /** Keeps `label` as the switch's accessible name but does not draw it, as in a table cell under its header. */
    hideLabel?: boolean
    hint?: string
    /** The caller renders the error itself (a form cell does), so the input only colours its border. */
    hideError?: boolean
    /** With `hideError`: the id of the element with the error, for a screen reader. */
    errorId?: string
    /** The id of a note that the caller shows beside the error, for a screen reader. */
    noteId?: string
    disabled?: boolean
    /** Called after the form value changes, so a caller can clear dependent fields in the change event itself. */
    onValueChange?: (value: boolean) => void
    /** Defaults to `name`, as on the other form inputs. */
    testID?: string
    wrapperProps?: ViewProps
    /** Called when the switch takes focus (a table notes which row the keyboard is in). */
    onFocus?: () => void
    /** Called when the switch loses focus (a table forgets the row the keyboard left). */
    onBlur?: () => void
}

export function Toggle<T extends FieldValues = Record<string, unknown>>({
    name,
    control,
    label,
    hideLabel = false,
    hint,
    hideError = false,
    errorId,
    noteId,
    disabled = false,
    onValueChange,
    testID,
    wrapperProps = {},
    onFocus,
    onBlur,
}: ToggleProps<T>) {
    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const switchRef = useFieldFocus<ViewInstance>(field)

    const { note, noteId: shownNoteId } = useInputNote({
        name,
        label,
        control,
        value: field.value,
        kind: 'toggle',
        hideError,
        noteId,
    })
    const ownErrorId = useId()
    const hasError = !!error

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            <View className="flex-row items-center justify-between gap-2">
                {hideLabel ? null : (
                    <Text className="shrink min-w-0 text-sm font-semibold text-foreground">
                        {label}
                    </Text>
                )}
                <Switch
                    ref={switchRef}
                    value={Boolean(field.value)}
                    onValueChange={next => {
                        field.onChange(next)
                        onValueChange?.(next)
                    }}
                    disabled={disabled}
                    onFocus={onFocus}
                    onBlur={onBlur}
                    accessibilityLabel={label}
                    isInvalid={hasError}
                    {...invalidA11y(
                        hasError,
                        describedBy(hasError && !hideError ? ownErrorId : errorId, shownNoteId)
                    )}
                    testID={testID ?? name}
                />
            </View>
            {hint && !hasError ? (
                <Text className="text-xs text-muted-foreground">{hint}</Text>
            ) : null}
            <LiveNoteText {...note} testID={`${testID ?? name}-note`} className="" />
            <FieldError message={hideError ? undefined : error?.message} id={ownErrorId} />
        </View>
    )
}
