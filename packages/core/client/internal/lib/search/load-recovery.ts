import { Platform } from 'react-native'

export interface Recovery {
    label: string
    run: () => void
}

/**
 * What the button beside a failed load of code does. On web the page must load again: the browser keeps the failure of a
 * file, and gives it again for each new try. A native app has all its files in one bundle, so another try can work.
 */
export const recoveryOf = (retry: () => void): Recovery =>
    Platform.OS === 'web'
        ? { label: 'Reload', run: () => location.reload() }
        : { label: 'Try again', run: retry }
