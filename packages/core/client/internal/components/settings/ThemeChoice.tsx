import { PreferenceFailure } from '@tinycld/core/client/internal/components/settings/PreferenceFailure'
import {
    type ThemePreference,
    useThemePreference,
} from '@tinycld/core/client/internal/lib/use-theme-preference'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Check } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

const CHOICES: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
]

/** The theme of the signed-in user, on each device. */
export function ThemeChoice() {
    const { preference, setPreference, isReady, isError, retry } = useThemePreference()
    const rows = CHOICES.map(({ value, label }) => (
        <ThemeRow
            key={value}
            testID={`theme-${value}`}
            label={label}
            isSelected={isReady && preference === value}
            isDisabled={!isReady}
            onPress={() => setPreference(value)}
        />
    ))
    return (
        <>
            <PreferenceFailure testID="theme-failure" isVisible={isError} onRetry={retry} />
            <View accessibilityRole="radiogroup" accessibilityLabel="Theme">
                {rows}
            </View>
        </>
    )
}

interface ThemeRowProps {
    testID: string
    label: string
    isSelected: boolean
    isDisabled: boolean
    onPress: () => void
}

function ThemeRow({ testID, label, isSelected, isDisabled, onPress }: ThemeRowProps) {
    return (
        <Pressable
            testID={testID}
            {...choiceA11y('radio', isSelected, isDisabled)}
            accessibilityLabel={label}
            disabled={isDisabled}
            onPress={onPress}
            className="h-12 flex-row items-center px-4"
        >
            <Text className="flex-1 text-base text-foreground">{label}</Text>
            <SelectedMark isVisible={isSelected} />
        </Pressable>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('primary')
    if (!isVisible) return null
    return <Check size={18} color={color} />
}
