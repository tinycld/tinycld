import {
    type ColorThemeSlug,
    DEFAULT_COLOR_THEME,
} from '@tinycld/core/client/internal/lib/color-themes'
import type { ThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface ThemeState {
    preference: ThemePreference
    colorTheme: ColorThemeSlug
}

/**
 * The theme of the app now. The choice of the user is a record, which only the pages below `DataProvider` can read, but
 * the sign-in and the overlays above them need a theme too. `ThemeSync` copies the record to this store.
 *
 * The device keeps the copy, so the app starts in the theme of the user, before the record is there. Another user starts
 * in the theme of the system.
 */
export const useThemeStore = create<ThemeState>()(
    persist((): ThemeState => ({ preference: 'system', colorTheme: DEFAULT_COLOR_THEME }), {
        name: 'tinycld_theme',
        storage: asyncStorage,
    })
)

resetOnUserChange(useThemeStore)
