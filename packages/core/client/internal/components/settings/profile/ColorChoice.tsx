import { AVATAR_COLOR_CLASS } from '@tinycld/core/client/internal/components/avatar/color-class'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { AVATAR_COLORS, type AvatarColor } from '@tinycld/core/shared/lib/avatar'
import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface ColorChoiceProps {
    /** The stored text. The server refuses a new wrong one, but a stored one can be no color of the list. */
    selected: string | null | undefined
    onSelect: (color: AvatarColor) => void
}

/** The background of the initials and of the emoji. */
export function ColorChoice({ selected, onSelect }: ColorChoiceProps) {
    const isDisabled = !useWritesAvailable().available
    const options = AVATAR_COLORS.map(color => ({
        value: color,
        label: color[0].toUpperCase() + color.slice(1),
        testID: `avatar-color-${color}`,
        className: 'h-11 w-11 items-center justify-center rounded-full',
        content: <Swatch color={color} isSelected={color === selected} />,
    }))
    return (
        <View className="gap-1">
            <Text className="text-sm font-semibold text-foreground">Color</Text>
            <ChoiceGroup
                label="Color"
                options={options}
                value={AVATAR_COLORS.find(color => color === selected) ?? null}
                onChoose={onSelect}
                arrowKeys="choose"
                isDisabled={isDisabled}
                // Two rows of four on a phone: eight do not fit in one row, and one color would stand alone
                className="-mx-1.5 w-[176px] flex-row flex-wrap sm:w-auto"
            />
        </View>
    )
}

function Swatch({ color, isSelected }: { color: AvatarColor; isSelected: boolean }) {
    // The color alone does not show the choice: white on yellow is hard to see
    const ring = isSelected ? 'border-foreground' : 'border-transparent'
    return (
        <View className={`rounded-full border-2 p-0.5 ${ring}`}>
            <View
                className={`h-7 w-7 items-center justify-center rounded-full ${AVATAR_COLOR_CLASS[color]}`}
            >
                <SelectedMark isVisible={isSelected} />
            </View>
        </View>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('avatar-foreground')
    if (!isVisible) return null
    return <Check size={16} color={color} />
}
