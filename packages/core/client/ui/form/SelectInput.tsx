import { describedBy, invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { ChevronDown } from 'lucide-react-native'
import { Fragment, useCallback, useId, useRef, useState } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Pressable, Text, View, type ViewInstance, type ViewProps } from 'react-native'
import type { SelectOption } from './ButtonGroup'
import { FieldError } from './FieldError'
import { LiveNoteText } from './LiveNote'
import { selectSections } from './select-sections'
import { useFieldFocus } from './use-field-focus'
import { useController } from './use-form'
import { useInputNote } from './use-input-note'

export type SelectInputProps<T extends FieldValues = Record<string, unknown>> = {
    name: Path<T>
    control: Control<T>
    label: string
    /** Keeps `label` as the trigger's accessible name but does not draw it, as in a table cell under its header. */
    hideLabel?: boolean
    options: SelectOption[]
    hint?: string
    /** The caller renders the error itself (a form cell does), so the input only colours its border. */
    hideError?: boolean
    /** With `hideError`: the id of the element with the error, for a screen reader. */
    errorId?: string
    disabled?: boolean
    /** Called after the form value changes to a different option, so a caller can clear dependent fields in the change event itself. */
    onValueChange?: (value: string) => void
    wrapperProps?: ViewProps
    /** Shown in the trigger while no option matches the value. */
    placeholder?: string
    /** Item test ids are `${testID}-${value}`. */
    testID?: string
    /**
     * Focuses the trigger once when it mounts, without opening the menu, so a
     * data-entry form can start on it. Web only in practice: React Native
     * focuses a non-text view only while its `enableImperativeFocus` feature
     * flag is on (off by default), so on native this does nothing.
     */
    autoFocus?: boolean
}

export function SelectInput<T extends FieldValues = Record<string, unknown>>({
    name,
    control,
    label,
    hideLabel = false,
    options,
    hint,
    hideError = false,
    errorId,
    disabled = false,
    onValueChange,
    wrapperProps = {},
    placeholder = '',
    testID,
    autoFocus = false,
}: SelectInputProps<T>) {
    const muted = useThemeColor('muted-foreground')
    // A disabled trigger keeps tabIndex -1 on web, which focus() still reaches.
    const focusOnMount = useFocusOnMount(autoFocus && !disabled)
    const {
        field,
        fieldState: { error },
    } = useController({ name, control })
    const triggerRef = useFieldFocus(field, { callerRef: focusOnMount })

    const { note, noteId } = useInputNote({
        name,
        label,
        control,
        value: field.value,
        kind: 'select',
        options,
        hideError,
    })
    const ownErrorId = useId()
    const [isOpen, setOpen] = useState(false)
    const hasError = !!error
    const shown = options.find(option => option.value === field.value)?.label ?? placeholder

    const choose = (value: string) => {
        const changed = field.value !== value
        field.onChange(value)
        if (changed) onValueChange?.(value)
    }

    const itemOf = (option: SelectOption) => (
        <Menu.Item
            key={option.value}
            label={option.label}
            indent={option.indent}
            isSelected={option.value === field.value}
            onSelect={() => choose(option.value)}
            testID={testID ? `${testID}-${option.value}` : undefined}
        />
    )

    const menuRows = selectSections(options).map((run, index) => {
        const key = `run-${index}`
        const items = run.options.map(itemOf)
        if (run.label === null) return <Fragment key={key}>{items}</Fragment>
        return (
            <Menu.Section key={key} label={run.label}>
                {items}
            </Menu.Section>
        )
    })

    const trigger = (
        <Pressable
            ref={triggerRef}
            className={`flex-row items-center justify-between gap-2 border rounded-md px-3 ${hasError ? 'border-danger' : 'border-border'}`}
            style={{ minHeight: 44 }}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${shown}`}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            disabled={disabled}
            aria-disabled={disabled}
            accessibilityState={{ disabled }}
            {...invalidA11y(
                hasError,
                describedBy(hasError && !hideError ? ownErrorId : errorId, noteId)
            )}
            testID={testID}
        >
            <Text className="shrink min-w-0 text-foreground text-sm">{shown}</Text>
            <ChevronDown size={12} color={muted} />
        </Pressable>
    )

    return (
        <View className="gap-1.5 mb-3" {...wrapperProps}>
            {label && !hideLabel ? (
                <Text className="text-sm font-semibold text-foreground">{label}</Text>
            ) : null}
            <Menu presentation="popover" trigger={trigger} onOpenChange={setOpen}>
                {menuRows}
            </Menu>
            {hint && !hasError ? (
                <Text className="text-xs text-muted-foreground">{hint}</Text>
            ) : null}
            <LiveNoteText {...note} testID={`${testID ?? name}-note`} className="" />
            <FieldError message={hideError ? undefined : error?.message} id={ownErrorId} />
        </View>
    )
}

// The prop is read once, at mount, as HTML's autofocus is: turning it on later
// or re-attaching the trigger never moves focus again. A ref, not a DOM query,
// so it reaches the same element on web and native.
function useFocusOnMount(autoFocus: boolean) {
    const pending = useRef(autoFocus)
    return useCallback((node: ViewInstance | null) => {
        if (!node || !pending.current) return
        pending.current = false
        node.focus()
    }, [])
}
