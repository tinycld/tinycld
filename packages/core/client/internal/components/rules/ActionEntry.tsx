import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    OptionMenu,
    PackageName,
    Problem,
    problemAt,
    type RemovalFocus,
    useFocusTarget,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import { SecretInput } from '@tinycld/core/client/internal/components/rules/SecretInput'
import { ValueInput } from '@tinycld/core/client/internal/components/rules/ValueInput'
import { appendPlaceholder } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type { RuleForm } from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import type { Direction } from '@tinycld/core/client/internal/lib/row-order'
import { type RowControls, useRowFocus } from '@tinycld/core/client/internal/lib/use-row-focus'
import type { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type {
    CatalogAction,
    CatalogField,
    CatalogParam,
    CatalogTrigger,
    RuleActionItem,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { ArrowDown, ArrowUp, Braces, Trash2 } from 'lucide-react-native'
import { useId, useRef } from 'react'
import { Pressable, type PressableProps, Text, View, type ViewInstance } from 'react-native'

type Moves = ReturnType<typeof useRowMoves<RuleActionItem>>

interface ActionEntryProps {
    form: RuleForm
    item: RuleActionItem
    index: number
    /** Undefined when the server does not know the action. */
    action: CatalogAction | undefined
    trigger: CatalogTrigger | undefined
    stored: RuleActionItem | undefined
    moves: Moves
    focus: RemovalFocus
    isNew: boolean
}

/** One action of the rule, with an input for each param. */
export function ActionEntry(props: ActionEntryProps) {
    const { form, item, index, action, trigger, stored, moves, focus, isNew } = props
    const label = action?.label ?? parseRefSafe(item.ref).id
    const path = `actions.${index}`
    const params = (action?.params ?? []).map((param, place) => (
        <ParamRow
            key={param.key}
            param={param}
            fields={trigger?.fields ?? []}
            value={item.params[param.key]}
            stored={stored?.params[param.key]}
            problem={problemAt(form.errors, `${path}.params.${param.key}`)}
            autoFocus={isNew && place === 0}
            onChange={value => form.setParam(item.uid, param.key, value)}
        />
    ))
    return (
        <View
            role="group"
            accessibilityLabel={label}
            className="gap-2.5 rounded-lg border border-border p-3"
            testID="rule-action"
        >
            <View className="flex-row items-center justify-between gap-2">
                <Text className="min-w-0 shrink text-sm text-foreground">
                    {`${index + 1}. ${label}`}
                    <PackageName triggerOrAction={item.ref} />
                </Text>
                <EntryButtons form={form} uid={item.uid} name={label} moves={moves} focus={focus} />
            </View>
            <Problem text={problemAt(form.errors, path)} />
            {params}
        </View>
    )
}

interface EntryButtonsProps {
    form: RuleForm
    uid: string
    name: string
    moves: Moves
    focus: RemovalFocus
}

function EntryButtons({ form, uid, name, moves, focus }: EntryButtonsProps) {
    const moveButton = useMoveButtons(moves, uid, name)
    const removeButton = useFocusTarget(focus, uid)
    return (
        <View className="flex-row">
            <RowAction {...moveButton('up')} icon={ArrowUp} />
            <RowAction {...moveButton('down')} icon={ArrowDown} />
            <RowAction
                ref={removeButton}
                label={`Remove ${name}`}
                icon={Trash2}
                onPress={() => {
                    focus.leave(form.draft.actions, uid)
                    form.removeAction(uid)
                }}
            />
        </View>
    )
}

/** The props of the two buttons that move an action. They keep the focus when it moves. */
function useMoveButtons(moves: Moves, uid: string, name: string) {
    const controls: RowControls = {
        // An action has no handle
        handle: useRef<ViewInstance>(null),
        up: useRef<ViewInstance>(null),
        down: useRef<ViewInstance>(null),
    }
    const canMove = { up: moves.canStep(uid, 'up'), down: moves.canStep(uid, 'down') }
    const focus = useRowFocus({ place: moves.placeOf(uid), canMove, controls })
    return (direction: Direction) => ({
        ref: controls[direction],
        label: `Move ${name} ${direction}`,
        isDisabled: !canMove[direction],
        onPress: () => {
            if (moves.step(uid, direction, focus.dropStep)) focus.noteStep(direction)
        },
        onFocus: () => focus.noteFocus(direction),
        onBlur: () => focus.noteBlur(direction),
    })
}

type ParamValue = RuleActionItem['params'][string]

interface ParamRowProps {
    param: CatalogParam
    /** The fields of the trigger, which a text can use. */
    fields: CatalogField[]
    value: ParamValue | undefined
    stored: ParamValue | undefined
    problem: string | undefined
    autoFocus: boolean
    onChange: (value: ParamValue) => void
}

const TYPED = new Set<CatalogField['type']>(['text', 'number', 'date'])

function ParamRow(props: ParamRowProps) {
    const { param, fields, value, stored, problem, autoFocus, onChange } = props
    const { label, field, template } = param
    // A number or a date from the record is a placeholder, which only a text can hold
    const takesPlaceholder = template && TYPED.has(field.type)
    const text = value === undefined ? '' : String(value)
    const errorId = useId()
    const input = param.secret ? (
        <SecretInput
            label={label}
            value={text}
            isStored={stored !== undefined && stored !== ''}
            isInvalid={problem !== undefined}
            errorId={errorId}
            onChange={onChange}
        />
    ) : (
        <ValueInput
            field={takesPlaceholder ? { ...field, type: 'text' } : field}
            op="eq"
            value={takesPlaceholder ? text : value}
            // An input with no usable value gives none, and the row must not keep the old one
            onChange={next => onChange(next ?? '')}
            accessibilityLabel={label}
            allowDecimal
            picks="action"
            canBeEmpty={!param.required}
            isInvalid={problem !== undefined}
            errorId={errorId}
            autoFocus={autoFocus}
        />
    )
    return (
        <View className="gap-1" testID={`rule-param-${param.key}`}>
            <Text className="text-xs text-muted-foreground">{label}</Text>
            <View className="flex-row items-center gap-1">
                {input}
                <PlaceholderMenu
                    isVisible={takesPlaceholder && !param.secret && fields.length > 0}
                    label={label}
                    fields={fields}
                    onSelect={key => onChange(appendPlaceholder(text, key))}
                />
            </View>
            <Problem text={problem} id={errorId} />
        </View>
    )
}

interface PlaceholderMenuProps {
    isVisible: boolean
    label: string
    fields: CatalogField[]
    onSelect: (key: string) => void
}

function PlaceholderMenu({ isVisible, label, fields, onSelect }: PlaceholderMenuProps) {
    if (!isVisible) return null
    const options = fields.map(field => ({ id: field.key, label: field.label }))
    return (
        <OptionMenu
            title="Insert a field"
            trigger={<PlaceholderButton accessibilityLabel={`Insert a field in ${label}`} />}
            sections={[{ id: 'fields', options }]}
            onSelect={onSelect}
        />
    )
}

/** Not a `RowAction`: `Menu` gives its trigger the props of a `Pressable`. */
function PlaceholderButton(props: Omit<PressableProps, 'children' | 'style'>) {
    const color = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    return (
        <Pressable
            accessibilityRole="button"
            className={`items-center justify-center rounded-md p-2 hover:bg-foreground/10 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            {...props}
        >
            <Braces size={14} color={color} />
        </Pressable>
    )
}
