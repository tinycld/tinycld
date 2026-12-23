import { PreferenceFailure } from '@tinycld/core/client/internal/components/settings/PreferenceFailure'
import { COLOR_THEMES } from '@tinycld/core/client/internal/lib/color-themes'
import { useColorTheme } from '@tinycld/core/client/internal/lib/use-color-theme'
import { useThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Check } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

/** The accent color of the signed-in user, on each device. */
export function ColorThemeChoice() {
    const { colorTheme, setColorTheme, isReady, isError, retry } = useColorTheme()
    const { resolved } = useThemePreference()
    const swatches = COLOR_THEMES.map(({ slug, label, swatch, swatchDark }) => (
        <Swatch
            key={slug}
            testID={`color-theme-${slug}`}
            label={label}
            color={resolved === 'dark' ? swatchDark : swatch}
            isSelected={isReady && colorTheme === slug}
            isDisabled={!isReady}
            onPress={() => setColorTheme(slug)}
        />
    ))
    return (
        <>
            <PreferenceFailure testID="color-theme-failure" isVisible={isError} onRetry={retry} />
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Accent color"
                className="flex-row flex-wrap gap-4 p-4"
            >
                {swatches}
            </View>
        </>
    )
}

interface SwatchProps {
    testID: string
    label: string
    /** From the list of the themes: each swatch shows a theme that is not the current one, so no token has its color. */
    color: string
    isSelected: boolean
    isDisabled: boolean
    onPress: () => void
}

function Swatch({ testID, label, color, isSelected, isDisabled, onPress }: SwatchProps) {
    const text = isSelected ? 'font-semibold text-foreground' : 'text-muted-foreground'
    return (
        <Pressable
            testID={testID}
            {...choiceA11y('radio', isSelected, isDisabled)}
            accessibilityLabel={label}
            disabled={isDisabled}
            onPress={onPress}
            className="w-20 items-center gap-1.5"
        >
            <View
                className="h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: color }}
            >
                <SelectedMark isVisible={isSelected} />
            </View>
            <Text className={`text-center text-xs ${text}`}>{label}</Text>
        </Pressable>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('background')
    if (!isVisible) return null
    return <Check size={18} color={color} />
}
