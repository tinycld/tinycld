'use client'
import { tva } from '@gluestack-ui/utils/nativewind-utils'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { type ChoiceOwnedProps, PressableChoice } from '@tinycld/core/client/ui/choice'
import React from 'react'
import { type Pressable, type PressableProps, View } from 'react-native'

const trackStyle = tva({
    base: 'flex-row items-center justify-start w-[44px] h-[28px] rounded-full px-[3px] bg-muted data-[checked=true]:bg-primary data-[checked=true]:justify-end data-[disabled=true]:opacity-40 data-[invalid=true]:border-2 data-[invalid=true]:border-danger web:cursor-pointer',
})

const thumbStyle = tva({
    base: 'w-[22px] h-[22px] rounded-full bg-background shadow-sm',
})

/** With the height of the track, 44 px for a finger. Not at the sides, where a neighbour can be near. Only on native. */
const HIT_SLOP = { top: 8, bottom: 8 }

/**
 * 44 px on the web, where `hitSlop` has no effect: a press on a child outside the track is a press on the switch. Only 4 px
 * are above, because the area lies over the rows before it, where another switch can be 4 px away. The rows after it lie
 * over the area.
 */
const TOUCH_AREA = 'hidden web:flex absolute inset-x-0 -top-1 -bottom-3'

type SwitchProps = Omit<PressableProps, ChoiceOwnedProps | 'children'> & {
    disabled?: boolean | null
    value?: boolean
    defaultValue?: boolean
    onValueChange?: (next: boolean) => void
    isDisabled?: boolean
    isInvalid?: boolean
    className?: string
}

export const Switch = React.forwardRef<React.ComponentRef<typeof Pressable>, SwitchProps>(
    function Switch(
        { value, defaultValue, onValueChange, disabled, isDisabled, isInvalid, className, ...rest },
        ref
    ) {
        const [internal, setInternal] = React.useState(defaultValue ?? false)
        const isControlled = value !== undefined
        const checked = isControlled ? !!value : internal
        const isDisabledFinal = !!(disabled ?? isDisabled)
        const isCoarse = useCoarsePointer()

        const onPress = () => {
            const next = !checked
            if (!isControlled) setInternal(next)
            onValueChange?.(next)
        }

        const dataChecked = checked ? 'true' : 'false'
        const dataDisabled = isDisabledFinal ? 'true' : 'false'
        const dataInvalid = isInvalid ? 'true' : 'false'

        return (
            <PressableChoice
                hitSlop={HIT_SLOP}
                {...rest}
                ref={ref}
                kind="switch"
                isChecked={checked}
                isDisabled={isDisabledFinal}
                onPress={onPress}
                data-checked={dataChecked}
                data-disabled={dataDisabled}
                data-invalid={dataInvalid}
                className={trackStyle({ class: className })}
            >
                {isCoarse ? <View className={TOUCH_AREA} /> : null}
                <View pointerEvents="none" data-checked={dataChecked} className={thumbStyle({})} />
            </PressableChoice>
        )
    }
)
