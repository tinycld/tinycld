import { getKeyValueStorage, storedKeys } from '@tinycld/core/client/internal/lib/key-value-storage'
import type { KeyValues } from './draft-storage'

/** What holds the drafts of this device: `localStorage` on the web, which all tabs share. */
export function openDraftDevice(): KeyValues {
    const store = getKeyValueStorage()
    return {
        keys: storedKeys,
        getItem: key => store.getItem(key),
        setItem: (key, value) => store.setItem(key, value),
        removeItem: key => store.removeItem(key),
    }
}

/** Only native has texts beside their keys. */
export function removeLostTexts(): void {}
