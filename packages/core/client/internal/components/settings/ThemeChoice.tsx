import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    type ThemePreference,
    useThemePreference,
} from '@tinycld/core/client/internal/lib/use-theme-preference'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { Check } from 'lucide-react-native'
import { Text } from 'react-native'

const CHOICES: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
]

/** The theme of the signed-in user, on each device. */
export function ThemeChoice() {
    const { preference, setPreference, isReady, isError, retry } = useThemePreference()
    const selected = isReady ? preference : null
    const options = CHOICES.map(({ value, label }) => ({
        value,
        label,
        testID: `theme-${value}`,
        // The row goes to the edge of the card, which would cut a ring around it
        className: 'h-12 flex-row items-center px-4 web:focus-visible:ring-inset',
        content: <ThemeRow label={label} isSelected={value === selected} />,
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

function ThemeRow({ label, isSelected }: { label: string; isSelected: boolean }) {
    return (
        <>
            <Text className="flex-1 text-base text-foreground">{label}</Text>
            <SelectedMark isVisible={isSelected} />
        </>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('primary')
    if (!isVisible) return null
    return <Check size={18} color={color} />
}
