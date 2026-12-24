import { isChunkLoadError } from 'one'
import { Platform } from 'react-native'

export interface Recovery {
    label: string
    run: () => void
}

/**
 * What a button beside a failure does. On web, a browser can keep the failure of a file that did not load, and a new
 * version on the server has other files: the page must load again. A native app has all its files.
 */
export const recoveryOf = (error: unknown, retry: () => void): Recovery =>
    Platform.OS === 'web' && isChunkLoadError(error)
        ? { label: 'Reload', run: () => location.reload() }
        : { label: 'Try again', run: retry }
