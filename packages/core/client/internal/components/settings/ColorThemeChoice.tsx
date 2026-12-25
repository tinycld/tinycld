import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { COLOR_THEMES } from '@tinycld/core/client/internal/lib/color-themes'
import { useColorTheme } from '@tinycld/core/client/internal/lib/use-color-theme'
import { useThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'

/** The accent color of the signed-in user, on each device. */
export function ColorThemeChoice() {
    const { colorTheme, setColorTheme, isReady, isError, retry } = useColorTheme()
    const { resolved } = useThemePreference()
    const selected = isReady ? colorTheme : null
    const options = COLOR_THEMES.map(({ slug, label, swatch, swatchDark }) => ({
        value: slug,
        label,
        testID: `color-theme-${slug}`,
        className: 'w-20 items-center gap-1.5 rounded-md',
        content: (
            <Swatch
                label={label}
                color={resolved === 'dark' ? swatchDark : swatch}
                isSelected={slug === selected}
            />
        ),
    }))
    return (
        <>
            <LoadFailure testID="color-theme-failure" isVisible={isError} onRetry={retry} />
            <ChoiceGroup
                label="Accent color"
                options={options}
                value={selected}
                onChoose={setColorTheme}
                arrowKeys="choose"
                isDisabled={!isReady}
                className="flex-row flex-wrap gap-4 p-4"
            />
        </>
    )
}

interface SwatchProps {
    label: string
    /** From the list of the themes: each swatch shows a theme that is not the current one, so no token has its color. */
    color: string
    isSelected: boolean
}

function Swatch({ label, color, isSelected }: SwatchProps) {
    const text = isSelected ? 'font-semibold text-foreground' : 'text-muted-foreground'
    return (
        <>
            <View
                className="h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: color }}
            >
                <SelectedMark isVisible={isSelected} />
            </View>
            <Text className={`text-center text-xs ${text}`}>{label}</Text>
        </>
    )
}

function SelectedMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('background')
    if (!isVisible) return null
    return <Check size={18} color={color} />
}
