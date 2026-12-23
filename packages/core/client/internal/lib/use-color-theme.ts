import {
    COLOR_THEMES,
    type ColorThemeSlug,
    DEFAULT_COLOR_THEME,
} from '@tinycld/core/client/internal/lib/color-themes'
import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'

const isColorTheme = (value: unknown): value is ColorThemeSlug =>
    COLOR_THEMES.some(({ slug }) => slug === value)

/** The colors that the signed-in user chose. It works only below `DataProvider`, as `useUserPreference` does. */
export function useColorTheme() {
    const [saved, setColorTheme, { isReady, isError, retry }] = useUserPreference<ColorThemeSlug>(
        'core',
        'color_theme',
        DEFAULT_COLOR_THEME
    )
    // The column takes each JSON value, and a wrong one must not reach the document
    const colorTheme = isColorTheme(saved) ? saved : DEFAULT_COLOR_THEME
    return { colorTheme, setColorTheme, isReady, isError, retry }
}
