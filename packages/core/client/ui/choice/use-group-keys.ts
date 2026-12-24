import { onKeyUp } from '@tinycld/core/client/internal/lib/on-key-up'
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { useRef, useState } from 'react'
import { Platform, type PressableProps, type ViewInstance } from 'react-native'

type KeyDownEvent = Parameters<NonNullable<PressableProps['onKeyDown']>>[0]

/** `choose`: the key moves the focus and chooses. `move`: it only moves the focus. */
export type ArrowKeys = 'choose' | 'move'

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

const isGroupKey = (key: string) => key in STEPS || key === 'Home' || key === 'End'

/** The option to which a key of the group goes from `current`, around at each end. */
function goTo<T>(key: string, enabled: readonly T[], current: T): T | undefined {
    if (key === 'Home') return enabled[0]
    if (key === 'End') return enabled.at(-1)
    return enabled.at((enabled.indexOf(current) + STEPS[key]) % enabled.length)
}

/** With one of these, the key is for the browser: Alt and the left arrow go back. */
function hasModifier({ nativeEvent }: KeyDownEvent): boolean {
    return (
        ('altKey' in nativeEvent && nativeEvent.altKey === true) ||
        ('ctrlKey' in nativeEvent && nativeEvent.ctrlKey === true) ||
        ('metaKey' in nativeEvent && nativeEvent.metaKey === true)
    )
}

const isRepeat = ({ nativeEvent }: KeyDownEvent) =>
    'repeat' in nativeEvent && nativeEvent.repeat === true

interface GroupKeys<T> {
    present: readonly T[]
    /** Those of `present` that the user can choose now, in their order. */
    enabled: readonly T[]
    value: T | null
    choose: (value: T) => void
    arrowKeys: ArrowKeys
}

/** The keys of a group of radio buttons on the web (WAI-ARIA), and its one stop for Tab. Gives the props of an option. */
export function useGroupKeys<T extends string>({
    present,
    enabled,
    value,
    choose,
    arrowKeys,
}: GroupKeys<T>) {
    const nodes = useRef(new Map<T, ViewInstance>())
    const [focused, setFocused] = useState<T | null>(null)
    // React sends no blur for an element that it removes
    if (focused !== null && !present.includes(focused)) setFocused(null)
    // The focus can be beside the choice. With the stop on the choice then, Shift+Tab could stay in the group.
    const tabStop = [focused, value].find(it => it !== null && enabled.includes(it)) ?? enabled[0]

    const onKeyDown = (event: KeyDownEvent, option: T) => {
        const { key } = event.nativeEvent
        // The focus stays on an option that goes off during a save. The keys then do nothing, and do not scroll the page.
        const isOff = !enabled.includes(option)
        pressOnSpace(event, () => {
            if (!isOff) choose(option)
        })
        if (Platform.OS !== 'web' || event.defaultPrevented) return
        if (!isGroupKey(key) || hasModifier(event)) return
        event.preventDefault()
        const next = isOff ? undefined : goTo(key, enabled, option)
        if (next === undefined) return
        nodes.current.get(next)?.focus()
        if (arrowKeys === 'move') return
        // A held key would save each option on the way. The first step does not wait: a screen reader can send no keyup.
        if (isRepeat(event)) onKeyUp(key, () => choose(next))
        else choose(next)
    }

    const tabIndexOf = (option: T): PressableProps['tabIndex'] => {
        // The keys are only on the web, so the keyboard of a tablet must reach each option
        if (Platform.OS !== 'web') return undefined
        return option === tabStop ? 0 : -1
    }

    return (option: T) => ({
        ref: (node: ViewInstance | null) => {
            if (node) nodes.current.set(option, node)
            else nodes.current.delete(option)
        },
        onKeyDown: (event: KeyDownEvent) => onKeyDown(event, option),
        onFocus: () => setFocused(option),
        onBlur: () => setFocused(current => (current === option ? null : current)),
        tabIndex: tabIndexOf(option),
    })
}
