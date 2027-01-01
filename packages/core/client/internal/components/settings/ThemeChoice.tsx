import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    type ThemePreference,
    useThemePreference,
} from '@tinycld/core/client/internal/lib/use-theme-preference'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'

const CHOICES: { value: ThemePreference; label: string; description: string }[] = [
    { value: 'system', label: 'System', description: 'Light or dark, as your device is' },
    { value: 'light', label: 'Light', description: 'Always light' },
    { value: 'dark', label: 'Dark', description: 'Always dark' },
]

/** The theme of the signed-in user, on each device. */
export function ThemeChoice() {
    const { preference, setPreference, isReady, isError, retry } = useThemePreference()
    const selected = isReady ? preference : null
    const options = CHOICES.map(({ value, label, description }) => ({
        value,
        label,
        hint: description,
        testID: `theme-${value}`,
        // The row goes to the edge of the card, which would cut a ring around it
        className: 'min-h-14 flex-row items-center px-4 py-2 web:focus-visible:ring-inset',
        content: (
            <ThemeRow label={label} description={description} isSelected={value === selected} />
        ),
    }))
    return (
        <>
            <LoadFailure testID="theme-failure" isVisible={isError} onRetry={retry} />
            <ChoiceGroup
                label="Theme"
                options={options}
                value={selected}
                onChoose={setPreference}
                arrowKeys="choose"
                isDisabled={!isReady}
            />
        </>
    )
}

interface ThemeRowProps {
    label: string
    description: string
    isSelected: boolean
}

function ThemeRow({ label, description, isSelected }: ThemeRowProps) {
    return (
        <>
            <View className="flex-1">
                <Text className="text-base text-foreground">{label}</Text>
                <Text className="text-sm text-muted-foreground">{description}</Text>
            </View>
            <SelectedMark isVisible={isSelected} />
        </>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('primary')
    if (!isVisible) return null
    return <Check size={18} color={color} />
}
