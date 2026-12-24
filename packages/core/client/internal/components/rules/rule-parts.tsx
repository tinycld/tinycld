// The small parts that the cards of the rule builder have in common.
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { ChevronDown, Plus } from 'lucide-react-native'
import { type ReactElement, type Ref, useLayoutEffect, useRef } from 'react'
import { get } from 'react-hook-form'
import { Pressable, type PressableProps, Text, type ViewInstance } from 'react-native'

interface SelectButtonProps extends Omit<PressableProps, 'children' | 'style'> {
    ref?: Ref<ViewInstance>
    /** What the menu is for, for a screen reader: "Field". */
    purpose: string
    /** The choice, or what to do before there is one. */
    text: string
    isInvalid?: boolean
    /** The id of the element with the error text. */
    errorId?: string
    className?: string
}

/** The button of a menu whose choice it shows. `Menu` gives it the press and the state. */
export function SelectButton(props: SelectButtonProps) {
    const { purpose, text, isInvalid = false, errorId, className = '', ...pressable } = props
    const color = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    const border = isInvalid ? 'border-danger' : 'border-border'
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${purpose}: ${text}`}
            {...invalidA11y(isInvalid, errorId)}
            className={`flex-row items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 ${border} ${touchTarget} ${className}`}
            {...pressable}
        >
            <Text className="min-w-0 shrink text-sm text-foreground" numberOfLines={1}>
                {text}
            </Text>
            <ChevronDown size={14} color={color} />
        </Pressable>
    )
}

interface Option {
    id: string
    label: string
    testID?: string
    isSelected?: boolean
    isDisabled?: boolean
    /** Why it is disabled. */
    description?: string
}

export interface OptionSection {
    id: string
    label?: string
    testID?: string
    options: Option[]
}

interface OptionMenuProps {
    /** The title of the sheet on a phone. */
    title: string
    trigger: ReactElement
    sections: OptionSection[]
    onSelect: (id: string) => void
}

/** A menu of choices, in one or more sections. */
export function OptionMenu({ title, trigger, sections, onSelect }: OptionMenuProps) {
    const rowsOf = ({ options }: OptionSection) =>
        options.map(({ id, ...option }) => (
            <Menu.Item key={id} {...option} onSelect={() => onSelect(id)} />
        ))
    const content = sections.map(section =>
        section.label === undefined ? (
            rowsOf(section)
        ) : (
            <Menu.Section key={section.id} label={section.label} testID={section.testID}>
                {rowsOf(section)}
            </Menu.Section>
        )
    )
    return (
        <Menu title={title} trigger={trigger} placement="bottom-start">
            {content}
        </Menu>
    )
}

interface AddButtonProps extends Omit<PressableProps, 'children' | 'style'> {
    ref?: Ref<ViewInstance>
    label: string
}

/** Adds a part to the rule: a text and not a full button, because a card can have many. */
export function AddButton({ label, ...pressable }: AddButtonProps) {
    const color = useThemeColor('link')
    const touchTarget = useTouchTarget()
    return (
        <Pressable
            accessibilityRole="button"
            className={`flex-row items-center gap-1 self-start rounded-md py-1 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            {...pressable}
        >
            <Plus size={14} color={color} />
            <Text className="text-sm text-link">{label}</Text>
        </Pressable>
    )
}

/** The message of a value of the draft, by its path. An error of a list is on its `root` when it has rows. */
export function problemAt(errors: object, path: string): string | undefined {
    const error: unknown = get(errors, path)
    const { message, root } = (error ?? {}) as { message?: unknown; root?: { message?: unknown } }
    const text = message ?? root?.message
    return typeof text === 'string' ? text : undefined
}

/** Why a card cannot be used. A stored rule keeps its trigger also when the server does not have it any more. */
export const noTriggerHint = ({ trigger }: { trigger: string }): string =>
    trigger === '' ? 'Choose a trigger first' : 'The trigger of this rule is not available.'

/** The package of a trigger or an action, beside its label. Core has no name that a person knows. */
export function PackageName({ triggerOrAction }: { triggerOrAction: string }) {
    const { pkg } = parseRefSafe(triggerOrAction)
    if (pkg === CORE_PKG_SLUG) return null
    return <Text className="text-xs text-muted-foreground">{` (${pkg})`}</Text>
}

interface ProblemProps {
    text: string | undefined
    /** The id that the input has in `invalidA11y`. */
    id?: string
}

/** The error of one part. It is no alert, as `FieldError` is: the summary above the buttons speaks each of them. */
export function Problem({ text, id }: ProblemProps) {
    if (text === undefined) return null
    return (
        <Text nativeID={id} className="text-xs text-danger">
            {text}
        </Text>
    )
}

/**
 * Where the focus goes when a row is removed, because its button goes away with it: to the button of a neighbour, or to
 * the button that adds a row.
 */
export function useRemovalFocus() {
    const target = useRef<string | null>(null)
    return {
        /** Call it before the removal, with all rows. */
        leave(rows: readonly { uid: string }[], uid: string): void {
            const place = rows.findIndex(row => row.uid === uid)
            target.current = (rows[place + 1] ?? rows[place - 1])?.uid ?? ADD
        },
        isTarget: (uid: string) => target.current === uid,
        reached(): void {
            target.current = null
        },
    }
}

export const ADD = 'add'
export type RemovalFocus = ReturnType<typeof useRemovalFocus>

/** The ref of a button that can get the focus after a removal. */
export function useFocusTarget(focus: RemovalFocus, uid: string) {
    const button = useRef<ViewInstance>(null)
    useLayoutEffect(() => {
        if (!focus.isTarget(uid) || button.current === null) return
        focus.reached()
        moveFocus(button.current)
    })
    return button
}
