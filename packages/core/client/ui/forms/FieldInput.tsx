import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { choiceA11y, groupA11y } from '@tinycld/core/client/lib/a11y-state'
import type {
    BuiltinFieldProps,
    CollabDoc,
    FieldMode,
    FormHostUi,
} from '@tinycld/core/client/lib/forms/host-ui'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import {
    type Control,
    NumberInput,
    RadioInput,
    SelectInput,
    TextAreaInput,
    TextInput,
    Toggle,
    useController,
} from '@tinycld/core/client/ui/form'
import { FieldCellContext, useFocusOnError } from '@tinycld/core/client/ui/form/use-field-focus'
import type { CustomKind, FormField, SelectOption } from '@tinycld/core/shared/lib/forms/definition'
import { resolveFragment } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import {
    type ChecklistItem,
    resolveKind,
    tableColumnsOf,
} from '@tinycld/core/shared/lib/forms/values'
import { CheckSquare, Square } from 'lucide-react-native'
import { type ComponentType, type ReactElement, use } from 'react'
import type { UseFormGetValues } from 'react-hook-form'
import { Pressable, Text, View } from 'react-native'
import { type FieldKindProps, fieldKinds } from './field-kinds'
import { ChecklistField } from './fields/ChecklistField'
import { DateField } from './fields/DateField'
import { NoFileStorage } from './fields/FileField'
import { formatComputed } from './fields/format-computed'
import { PendingFileField } from './fields/PendingFileField'
import { TableField } from './fields/TableField'

export interface FieldInputProps {
    host: FormHost
    ui: FormHostUi | null
    field: FormField
    control: Control<FormValues>
    /** Reads the form's values when a write runs; a table builds its next rows from them. */
    getValues: UseFormGetValues<FormValues>
    mode: FieldMode
    recordId?: string
    /** Options from a set_options rule, overriding the field's own. */
    options?: SelectOption[]
    collab?: CollabDoc | null
    /** Enter in a single-line input; the wizard moves to the next page. */
    onSubmitEditing?: () => void
    /** The width the form lays out in; a table shows its rows as cards when narrow. 0 is unmeasured. */
    containerWidth?: number
    /** The live computed values (`applyComputed` over the form); without them a computed field shows its stored value. */
    computed?: FormValues
    /** Create mode on a page with no session: hold picked files until submit. */
    pendingFiles?: boolean
    isInvalid?: boolean
    /** The form requires a value now: by the field, or by a rule. */
    isRequired?: boolean
    /** The ids of the error and the note that the cell shows now, for a screen reader. */
    errorId?: string
}

type KindProps = FieldKindProps
type Resolved = KindProps['resolved']

function Uncontrolled<T>({
    name,
    control,
    render,
}: {
    name: string
    control: Control<FormValues>
    render: (value: T, onChange: (v: T) => void, isInvalid: boolean) => ReactElement
}) {
    const { field, fieldState } = useController({ name, control })
    const cellRef = use(FieldCellContext)
    useFocusOnError(field, () => cellRef?.current ?? null)
    return render(field.value as T, field.onChange, fieldState.invalid)
}

function CheckboxRow({
    option,
    isChecked,
    onToggle,
    disabled,
}: {
    option: SelectOption
    isChecked: boolean
    onToggle: (v: string) => void
    disabled: boolean
}) {
    const fg = useThemeColor('foreground')
    const Icon = isChecked ? CheckSquare : Square
    return (
        <Pressable
            onPress={() => onToggle(option.value)}
            onKeyDown={pressOnSpace}
            disabled={disabled}
            {...choiceA11y('checkbox', isChecked, disabled)}
            className="flex-row items-center py-1"
        >
            <Icon size={18} color={fg} />
            <Text className="shrink min-w-0 text-foreground ml-2">{option.label}</Text>
        </Pressable>
    )
}

function CheckboxRows({
    options,
    selected,
    onToggle,
    disabled,
    testID,
    label,
    isInvalid,
    errorId,
}: {
    options: SelectOption[]
    selected: string[]
    onToggle: (v: string) => void
    disabled: boolean
    testID: string
    label: string
    isInvalid: boolean
    errorId?: string
}) {
    return (
        <View testID={testID} {...groupA11y(label, isInvalid, errorId)}>
            {options.map(o => (
                <CheckboxRow
                    key={o.value}
                    option={o}
                    isChecked={selected.includes(o.value)}
                    onToggle={onToggle}
                    disabled={disabled}
                />
            ))}
        </View>
    )
}

function CheckboxGroup({
    name,
    control,
    options,
    disabled,
    testID,
    label,
    errorId,
}: {
    name: string
    control: Control<FormValues>
    options: SelectOption[]
    disabled: boolean
    testID: string
    label: string
    errorId?: string
}) {
    return (
        <Uncontrolled<string[] | null>
            name={name}
            control={control}
            render={(value, onChange, isInvalid) => {
                const selected = Array.isArray(value) ? value : []
                const toggle = (v: string) =>
                    onChange(
                        selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]
                    )
                return (
                    <CheckboxRows
                        options={options}
                        selected={selected}
                        onToggle={toggle}
                        disabled={disabled}
                        testID={testID}
                        label={label}
                        isInvalid={isInvalid}
                        errorId={errorId}
                    />
                )
            }}
        />
    )
}

function NumberKind({ field, control, resolved, disabled, testID, label, errorId }: KindProps) {
    const { custom } = resolved
    const num = custom?.kind === 'number' ? custom : undefined
    return (
        <NumberInput
            control={control}
            hideError
            errorId={errorId}
            name={field.key}
            min={num?.min}
            max={num?.max}
            increment={num?.step}
            allowDecimal
            disabled={disabled}
            testID={testID}
            accessibilityLabel={label}
        />
    )
}

function selectDisplay(resolved: Resolved): 'dropdown' | 'radio' | 'checkbox' {
    const { custom, builtin } = resolved
    const sel = custom?.kind === 'select' ? custom : undefined
    const multiple = sel?.multiple ?? builtin?.multiple ?? false
    return multiple ? 'checkbox' : (sel?.display ?? 'dropdown')
}

/**
 * True when a built-in declared `chrome: 'bare'`, its host component is
 * present, and the form shows a record (edit or read): the host component draws
 * everything and the cell is only the width wrapper. Core passes it no error,
 * required mark or description, so a bare built-in must validate and label
 * itself. Without the component the labelled cell stays, so the field is not
 * an empty gap. The design canvas keeps the labelled cell.
 */
export function rendersBare(
    host: FormHost,
    field: FormField,
    ui: FormHostUi | null,
    mode: FieldMode
): boolean {
    if (mode !== 'edit' && mode !== 'read') return false
    const resolved = resolveKind(host, field)
    return resolved.builtin?.chrome === 'bare' && hasHostComponent(resolved, ui)
}

/**
 * True when the input renders the field's label itself (a toggle, a radio
 * list, a single-choice list, a bare built-in on a record), so the cell does
 * not repeat it.
 */
export function rendersOwnLabel(
    host: FormHost,
    field: FormField,
    ui: FormHostUi | null,
    mode?: FieldMode
): boolean {
    if (mode && rendersBare(host, field, ui, mode)) return true
    const resolved = resolveKind(host, field)
    if (hasHostComponent(resolved, ui)) return false
    if (resolved.kind === 'toggle') return true
    // The read value has no label of its own, so the cell keeps the label.
    if (resolved.kind === 'select' && mode === 'read') return false
    return resolved.kind === 'select' && selectDisplay(resolved) !== 'checkbox'
}

function labelsOf(value: unknown, opts: { value: string; label: string }[]): string {
    const single = value ? [value] : []
    const chosen = Array.isArray(value) ? value : single
    return chosen.map(v => opts.find(o => o.value === v)?.label ?? String(v)).join(', ')
}

/** Read mode: the chosen labels, not the whole option list as disabled chips. */
function SelectReadValue({
    field,
    control,
    options,
    testID,
    label,
}: Pick<KindProps, 'field' | 'control' | 'testID' | 'label'> & {
    options: { value: string; label: string }[]
}) {
    return (
        <Uncontrolled<unknown>
            name={field.key}
            control={control}
            render={value => {
                const text = labelsOf(value, options)
                return (
                    <Text
                        testID={testID}
                        accessibilityLabel={label}
                        className={text ? 'text-foreground' : 'text-muted-foreground'}
                    >
                        {text || 'Empty'}
                    </Text>
                )
            }}
        />
    )
}

function SelectKind({
    field,
    control,
    resolved,
    options,
    disabled,
    testID,
    label,
    mode,
    errorId,
}: KindProps) {
    const sel = resolved.custom?.kind === 'select' ? resolved.custom : undefined
    const opts = options ?? sel?.options ?? []
    if (mode === 'read') {
        return (
            <SelectReadValue
                field={field}
                control={control}
                options={opts}
                testID={testID}
                label={label}
            />
        )
    }
    const display = selectDisplay(resolved)
    if (display === 'checkbox') {
        return (
            <CheckboxGroup
                name={field.key}
                control={control}
                options={opts}
                disabled={disabled}
                testID={testID}
                label={label}
                errorId={errorId}
            />
        )
    }
    if (display === 'radio') {
        return (
            <RadioInput
                control={control}
                hideError
                errorId={errorId}
                name={field.key}
                label={label}
                options={opts}
                disabled={disabled}
                wrapperProps={{ testID }}
            />
        )
    }
    // "dropdown", the default: a menu, not the options drawn in place.
    return (
        <SelectInput
            control={control}
            hideError
            errorId={errorId}
            name={field.key}
            label={label}
            options={opts}
            disabled={disabled}
            placeholder="Choose…"
            wrapperProps={{ testID }}
        />
    )
}

function DateKind({ field, control, resolved, disabled, testID, label, errorId }: KindProps) {
    const withTime = resolved.custom?.kind === 'date' && resolved.custom.time
    return (
        <Uncontrolled<string | null>
            name={field.key}
            control={control}
            render={(v, set, isInvalid) => (
                <DateField
                    value={v}
                    onChange={set}
                    withTime={withTime}
                    disabled={disabled}
                    testID={testID}
                    accessibilityLabel={label}
                    isInvalid={isInvalid}
                    errorId={errorId}
                />
            )}
        />
    )
}

function ChecklistKind({ field, control, disabled, testID, label, errorId }: KindProps) {
    return (
        <Uncontrolled<ChecklistItem[] | null>
            name={field.key}
            control={control}
            render={(v, set, isInvalid) => (
                <ChecklistField
                    value={v}
                    onChange={set}
                    disabled={disabled}
                    testID={testID}
                    accessibilityLabel={label}
                    isInvalid={isInvalid}
                    errorId={errorId}
                />
            )}
        />
    )
}

function isCollaborative(resolved: Resolved): boolean {
    const { custom, builtin } = resolved
    if (custom && 'collaborative' in custom && custom.collaborative) return true
    return builtin?.collaborative ?? false
}

function fragmentFor(
    host: FormHost,
    resolved: Resolved,
    key: string,
    recordId: string | undefined
): string | undefined {
    const template = host.collaborative?.fragment
    if (!isCollaborative(resolved) || !recordId || !template) return undefined
    return resolveFragment(template, recordId, key, resolved.kind === 'markdown' ? 'md' : 'html')
}

/** Mounts a host component for a built-in with the props every host component receives. */
function HostMount({
    Component,
    ...props
}: KindProps & { Component: ComponentType<BuiltinFieldProps> | undefined }) {
    const { field, control, mode, recordId, resolved, disabled, collab, host } = props
    if (!Component) return null
    const fragment = fragmentFor(host, resolved, field.key, recordId)
    return (
        <Uncontrolled<unknown>
            name={field.key}
            control={control}
            render={(value, onChange, isInvalid) => (
                <Component
                    fieldKey={field.key}
                    label={field.label}
                    recordId={recordId}
                    value={value}
                    onChange={onChange}
                    mode={mode}
                    disabled={disabled}
                    collab={collab}
                    fragment={fragment}
                    isInvalid={isInvalid}
                    errorId={props.errorId}
                />
            )}
        />
    )
}

function HostComponent(props: KindProps) {
    const Component = props.ui?.components[props.resolved.builtin?.component ?? '']
    return <HostMount {...props} Component={Component} />
}

function pinnedComponentFor(resolved: Resolved, ui: FormHostUi | null) {
    return ui?.pinned?.[resolved.builtin?.component ?? '']
}

/**
 * True when the host draws a pinned row above this field: a built-in whose
 * component has a `pinned` entry, on a record (edit or read), the same mode
 * rule as `rendersBare`.
 */
export function hasPinnedRow(
    host: FormHost,
    field: FormField,
    ui: FormHostUi | null,
    mode: FieldMode
): boolean {
    if (mode !== 'edit' && mode !== 'read') return false
    return Boolean(pinnedComponentFor(resolveKind(host, field), ui))
}

/** The host's pinned row for a field, or null when the host declares none. */
export function PinnedHostRow(props: FieldInputProps): ReactElement | null {
    if (!hasPinnedRow(props.host, props.field, props.ui, props.mode)) return null
    const resolved = resolveKind(props.host, props.field)
    return (
        <HostMount
            {...kindPropsFor(props, resolved)}
            Component={pinnedComponentFor(resolved, props.ui)}
        />
    )
}

/** A host component replaces core rendering for any built-in that names one, the collaborative kinds included. */
function hasHostComponent(resolved: Resolved, ui: FormHostUi | null): boolean {
    const name = resolved.builtin?.component
    return Boolean(name && ui?.components[name])
}

/** The kind of the control that core draws, or `custom` when a component of the host draws the field. */
export function drawnKind(host: FormHost, field: FormField, ui: FormHostUi | null): string {
    const resolved = resolveKind(host, field)
    return hasHostComponent(resolved, ui) ? 'custom' : resolved.kind
}

/** The canvas never mounts a host component:it stands in for the package's own UI. */
function DesignPlaceholder({ host }: { host: FormHost }) {
    return (
        <View className="rounded-md border border-dashed border-border px-3 py-2">
            <Text className="text-muted-foreground text-sm">Shown by {host.packageName}</Text>
        </View>
    )
}

function computedDecimals(resolved: Resolved): number {
    if (resolved.custom?.kind === 'computed') return resolved.custom.decimals
    return resolved.builtin?.decimals ?? 0
}

function ComputedText({
    value,
    decimals,
    testID,
    label,
}: {
    value: unknown
    decimals: number
    testID: string
    label: string
}) {
    const text = formatComputed(value, decimals)
    const tone = text ? 'text-foreground' : 'text-muted-foreground'
    return (
        <Text testID={testID} accessibilityLabel={label} className={`py-2 ${tone}`}>
            {text || '—'}
        </Text>
    )
}

/** Read-only: the value updates as the fields it reads change. */
function ComputedKind({ field, control, resolved, computed, mode, testID, label }: KindProps) {
    const decimals = computedDecimals(resolved)
    if (mode === 'design') {
        return (
            <Text testID={testID} accessibilityLabel={label} className="py-2 text-muted-foreground">
                Calculated
            </Text>
        )
    }
    if (computed) {
        return (
            <ComputedText
                value={computed[field.key]}
                decimals={decimals}
                testID={testID}
                label={label}
            />
        )
    }
    return (
        <Uncontrolled<unknown>
            name={field.key}
            control={control}
            render={value => (
                <ComputedText value={value} decimals={decimals} testID={testID} label={label} />
            )}
        />
    )
}

const ignoreChange = () => {}

/** A host draws a computed built-in (as money, say) from the live value; it is never edited. */
function HostComputed(props: KindProps) {
    const Component = props.ui?.components[props.resolved.builtin?.component ?? '']
    if (!Component) return null
    return (
        <Component
            fieldKey={props.field.key}
            label={props.field.label}
            recordId={props.recordId}
            value={props.computed?.[props.field.key]}
            onChange={ignoreChange}
            mode={props.mode}
            disabled
        />
    )
}

function TableKind(props: KindProps) {
    const { host, ui, field, control, getValues, mode, recordId, resolved, testID, label } = props
    const columns = tableColumnsOf(host, field) ?? []
    return (
        <TableField
            ui={ui}
            name={field.key}
            label={label}
            columns={columns}
            control={control}
            getValues={getValues}
            mode={mode}
            recordId={recordId}
            containerWidth={props.containerWidth ?? 0}
            computedRows={props.computed?.[field.key]}
            isHostTable={resolved.builtin?.storage === 'rows'}
            rowKinds={resolved.builtin?.rowKinds}
            rowShortcuts={resolved.builtin?.rowShortcuts ?? false}
            insertShortcuts={resolved.builtin?.insertShortcuts}
            testID={testID}
            isInvalid={props.isInvalid ?? false}
            errorId={props.errorId}
        />
    )
}

/** With no record yet, the files wait in the page until the record is saved: see `useSaveRecordWithFiles`. */
function PendingFileKind(props: KindProps) {
    const { host, field, control, resolved, mode, disabled, testID, label } = props
    const { custom, builtin } = resolved
    const file = custom?.kind === 'file' ? custom : undefined
    if (mode === 'create' && !props.pendingFiles && !host.files)
        return <NoFileStorage host={host} />
    return (
        <Uncontrolled<string | string[] | null>
            name={field.key}
            control={control}
            render={(value, onChange) => (
                <PendingFileField
                    value={value}
                    onChange={onChange}
                    multiple={file?.multiple ?? builtin?.multiple ?? false}
                    accept={file?.accept ?? []}
                    disabled={disabled}
                    testID={testID}
                    accessibilityLabel={label}
                />
            )}
        />
    )
}

/** The input of a kind that `fieldKinds` gives, and the file input of a record that is not stored yet. */
function RegisteredKind({ kind, ...props }: KindProps & { kind: CustomKind }) {
    const hasNoRecord = props.pendingFiles || !props.recordId
    const Component = kind === 'file' && hasNoRecord ? PendingFileKind : fieldKinds[kind]
    if (Component) return <Component {...props} />
    return (
        // No `accessibilityLabel`: a native screen reader would say it in place of the text
        <Text testID={props.testID} className="py-2 text-muted-foreground">
            This field is not available yet.
        </Text>
    )
}

const autofillOf = (key: string) => (key === 'name' || key === 'email' ? key : undefined)

function KindInput(props: KindProps) {
    const { field, control, resolved, disabled, testID, label, errorId } = props
    switch (resolved.kind) {
        case 'text':
            return (
                <TextInput
                    control={control}
                    hideError
                    errorId={errorId}
                    name={field.key}
                    placeholder={field.placeholder}
                    editable={!disabled}
                    testID={testID}
                    accessibilityLabel={label}
                    onSubmitEditing={props.onSubmitEditing}
                    // The form moves the focus after a submit. A blur on submit can come after that, and takes it away
                    blurOnSubmit={!props.onSubmitEditing}
                    // A visitor types their own name and address. In a record of the app, they are another person's
                    autoComplete={props.pendingFiles ? autofillOf(field.key) : undefined}
                />
            )
        case 'textarea':
            return (
                <TextAreaInput
                    control={control}
                    hideError
                    errorId={errorId}
                    name={field.key}
                    placeholder={field.placeholder}
                    editable={!disabled}
                    testID={testID}
                    accessibilityLabel={label}
                />
            )
        case 'number':
            return <NumberKind {...props} />
        case 'toggle':
            return (
                <Toggle
                    control={control}
                    hideError
                    errorId={errorId}
                    name={field.key}
                    label={label}
                    disabled={disabled}
                    wrapperProps={{ testID }}
                />
            )
        case 'select':
            return <SelectKind {...props} />
        case 'date':
            return <DateKind {...props} />
        case 'checklist':
            return <ChecklistKind {...props} />
        case 'user':
        case 'file':
        case 'markdown':
        case 'richtext':
            return <RegisteredKind {...props} kind={resolved.kind} />
        case 'table':
            return <TableKind {...props} />
        case 'computed':
            return <ComputedKind {...props} />
        default:
            return <Text className="text-muted-foreground">{field.label} has no input.</Text>
    }
}

function kindPropsFor(props: FieldInputProps, resolved: Resolved): KindProps {
    return {
        ...props,
        resolved,
        disabled: props.mode === 'read' || props.mode === 'design',
        testID: `form-input-${props.field.key}`,
        label: props.field.label,
    }
}

export function FieldInput(props: FieldInputProps) {
    const resolved = resolveKind(props.host, props.field)
    const kindProps = kindPropsFor(props, resolved)
    if (hasHostComponent(resolved, props.ui)) {
        if (props.mode === 'design') return <DesignPlaceholder host={props.host} />
        // A section is host chrome with no value of its own; it has nothing to show before the record exists.
        if (resolved.kind === 'section' && props.mode !== 'edit' && props.mode !== 'read')
            return null
        if (resolved.kind === 'computed') return <HostComputed {...kindProps} />
        return <HostComponent {...kindProps} />
    }
    if (resolved.kind === 'section') return null
    return <KindInput {...kindProps} />
}
