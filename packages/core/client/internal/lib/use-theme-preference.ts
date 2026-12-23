import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'
import { useColorScheme } from 'react-native'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark']

const isPreference = (value: unknown): value is ThemePreference =>
    PREFERENCES.some(preference => preference === value)

/** The theme that `preference` gives on this device. A screen before the sign-in has the preference `system`. */
export function useResolvedTheme(preference: ThemePreference): ResolvedTheme {
    const systemScheme = useColorScheme()
    if (preference !== 'system') return preference
    return systemScheme === 'dark' ? 'dark' : 'light'
}

/** The theme that the signed-in user chose. It works only below `DataProvider`, as `useUserPreference` does. */
export function useThemePreference() {
    const [saved, setPreference, { isReady, isError, retry }] = useUserPreference<ThemePreference>(
        'core',
        'theme',
        'system'
    )
    // The column takes each JSON value, and a wrong one must not reach the document
    const preference = isPreference(saved) ? saved : 'system'
    const resolved = useResolvedTheme(preference)
    return { preference, resolved, setPreference, isReady, isError, retry }
}
