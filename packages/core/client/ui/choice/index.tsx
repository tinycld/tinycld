import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import type { ReactNode, Ref } from 'react'
import {
    Pressable,
    type PressableProps,
    View,
    type ViewInstance,
    type ViewProps,
} from 'react-native'
import { type ArrowKeys, useGroupKeys } from './use-group-keys'

export type { ArrowKeys }

const FOCUS_RING = 'web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring'

/** The props of a pressable that a choice sets itself. */
export type ChoiceOwnedProps =
    | 'accessibilityRole'
    | 'accessibilityState'
    | 'aria-checked'
    | 'aria-disabled'
    | 'disabled'
    | 'onPress'
    | 'role'

/** The role and the state. For a radio, use `ChoiceGroup`: a group of them has more keys. */
type ChoiceState =
    | { kind: 'checkbox'; isChecked: boolean | 'mixed' }
    // ARIA has no mixed switch
    | { kind: 'switch'; isChecked: boolean }

export type PressableChoiceProps = Omit<PressableProps, ChoiceOwnedProps> &
    ChoiceState & {
        ref?: Ref<ViewInstance>
        isDisabled?: boolean
        onPress: () => void
    }

/**
 * A checkbox or a switch with a look of its own: the caller draws the children. It has the state for a screen reader, the
 * focus ring and, on the web, the Space key, which the `Pressable` of React Native Web gives only to a button.
 */
export function PressableChoice({
    kind,
    isChecked,
    isDisabled = false,
    onPress,
    onKeyDown,
    className = '',
    ...rest
}: PressableChoiceProps) {
    const handleKeyDown: PressableProps['onKeyDown'] = event => {
        onKeyDown?.(event)
        // The focus stays when a save disables the control, and Space must not scroll the page then
        pressOnSpace(event, () => {
            if (!isDisabled) onPress()
        })
    }
    return (
        <Pressable
            {...rest}
            {...choiceA11y(kind, isChecked, isDisabled)}
            disabled={isDisabled}
            onPress={onPress}
            onKeyDown={handleKeyDown}
            className={`${FOCUS_RING} ${className}`}
        />
    )
}

export interface ChoiceOption<T extends string> {
    value: T
    /** The name for a screen reader. */
    label: string
    hint?: string
    testID?: string
    isDisabled?: boolean
    className?: string
    /** What the option shows. */
    content: ReactNode
}

export interface ChoiceGroupProps<T extends string> extends Omit<ViewProps, 'children' | 'role'> {
    /** The name of the group for a screen reader. */
    label: string
    options: readonly ChoiceOption<T>[]
    /** Null when no option is chosen, for example while the choice loads. */
    value: T | null
    /** The option is another one than `value`. */
    onChoose: (value: T) => void
    /**
     * What an arrow key, Home and End do on the web. `choose` moves the focus and chooses, as each group of radio buttons.
     * `move` only moves the focus, and Space or Enter chooses: for a choice that saves at once and that is not harmless on
     * the way to another one, such as the access of a person.
     */
    arrowKeys: ArrowKeys
    isDisabled?: boolean
}

/** One choice of some options, with a look of its own. For a field of a form, use `RadioInput` or `ButtonGroup`. */
export function ChoiceGroup<T extends string>({
    label,
    options,
    value,
    onChoose,
    arrowKeys,
    isDisabled = false,
    ...rest
}: ChoiceGroupProps<T>) {
    const choose = (next: T) => {
        if (next !== value) onChoose(next)
    }
    const isOff = (option: ChoiceOption<T>) => isDisabled || option.isDisabled === true
    const enabled = options.filter(option => !isOff(option)).map(option => option.value)
    const present = options.map(option => option.value)
    const propsOf = useGroupKeys({ present, enabled, value, choose, arrowKeys })
    const items = options.map(option => (
        <Pressable
            key={option.value}
            testID={option.testID}
            {...choiceA11y('radio', option.value === value, isOff(option))}
            accessibilityLabel={option.label}
            accessibilityHint={option.hint}
            disabled={isOff(option)}
            onPress={() => choose(option.value)}
            {...propsOf(option.value)}
            className={`${FOCUS_RING} ${option.className ?? ''}`}
        >
            {option.content}
        </Pressable>
    ))
    return (
        <View {...rest} accessibilityRole="radiogroup" accessibilityLabel={label}>
            {items}
        </View>
    )
}
