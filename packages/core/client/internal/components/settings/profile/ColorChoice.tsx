import { AVATAR_COLOR_CLASS } from '@tinycld/core/client/internal/components/avatar/color-class'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { AVATAR_COLORS, type AvatarColor } from '@tinycld/core/shared/lib/avatar'
import { Check } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import {
    Platform,
    Pressable,
    type PressableProps,
    Text,
    View,
    type ViewInstance,
} from 'react-native'

interface ColorChoiceProps {
    /** The stored text. The server takes each text, so it can be no color of the list. */
    selected: string | null | undefined
    onSelect: (color: AvatarColor) => void
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** The background of the initials and of the emoji. As in each group of radio buttons, an arrow key selects the next one. */
export function ColorChoice({ selected, onSelect }: ColorChoiceProps) {
    const swatches = useRef(new Map<AvatarColor, ViewInstance>())
    const isDisabled = !useWritesAvailable().available
    // The Tab key stops one time in the group
    const tabStop = AVATAR_COLORS.find(color => color === selected) ?? AVATAR_COLORS[0]
    const selectFrom = (color: AvatarColor, step: number) => {
        const { length } = AVATAR_COLORS
        const next = AVATAR_COLORS[(AVATAR_COLORS.indexOf(color) + step + length) % length]
        swatches.current.get(next)?.focus()
        onSelect(next)
    }
    const items = AVATAR_COLORS.map(color => (
        <Swatch
            key={color}
            ref={node => {
                if (node) swatches.current.set(color, node)
                else swatches.current.delete(color)
            }}
            color={color}
            isSelected={color === selected}
            isTabStop={color === tabStop}
            isDisabled={isDisabled}
            onPress={() => onSelect(color)}
            onStep={step => selectFrom(color, step)}
        />
    ))
    return (
        <View className="gap-1">
            <Text className="text-sm font-semibold text-foreground">Color</Text>
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Color"
                // Two rows of four on a phone: eight do not fit in one row, and one color would stand alone
                className="-mx-1.5 w-[176px] flex-row flex-wrap sm:w-auto"
            >
                {items}
            </View>
        </View>
    )
}

interface SwatchProps {
    ref: Ref<ViewInstance>
    color: AvatarColor
    isSelected: boolean
    isTabStop: boolean
    isDisabled: boolean
    onPress: () => void
    onStep: (step: number) => void
}

function Swatch(props: SwatchProps) {
    const { ref, color, isSelected, isTabStop, isDisabled, onPress, onStep } = props
    const onKeyDown: PressableProps['onKeyDown'] = event => {
        const step = STEPS[event.nativeEvent.key]
        if (step === undefined || isDisabled) return
        event.preventDefault()
        onStep(step)
    }
    // The color alone does not show the choice: white on yellow is hard to see
    const ring = isSelected ? 'border-foreground' : 'border-transparent'
    return (
        <Pressable
            ref={ref}
            testID={`avatar-color-${color}`}
            {...choiceA11y('radio', isSelected, isDisabled)}
            accessibilityLabel={color[0].toUpperCase() + color.slice(1)}
            disabled={isDisabled}
            onPress={onPress}
            onKeyDown={onKeyDown}
            // The arrow keys are only on web
            tabIndex={Platform.OS !== 'web' || isTabStop ? 0 : -1}
            className="h-11 w-11 items-center justify-center rounded-full web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <View className={`rounded-full border-2 p-0.5 ${ring}`}>
                <View
                    className={`h-7 w-7 items-center justify-center rounded-full ${AVATAR_COLOR_CLASS[color]}`}
                >
                    <SelectedMark isVisible={isSelected} />
                </View>
            </View>
        </Pressable>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('avatar-foreground')
    if (!isVisible) return null
    return <Check size={16} color={color} />
}
