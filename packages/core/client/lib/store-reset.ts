import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'

interface ResettableStore<T> {
    getInitialState(): T
    setState(state: T, replace: true): void
    /** Of a `persist` store. It is not there when the browser blocks site data: then nothing is saved. */
    persist?: { getOptions(): { name?: string }; hasHydrated(): boolean }
}

/** The user whose content a `persist` store saved on this device. Null for a store that saves nothing. */
function savedOwnerOf<T>({ persist }: ResettableStore<T>) {
    const name = persist?.getOptions().name
    if (name === undefined) return null
    const key = `${name}.owner`
    return {
        // Also true with no saved owner: nobody knows whose content it is then
        isOther: (owner: string) => getKeyValueStorage().getItem(key) !== owner,
        save(owner: string): void {
            const storage = getKeyValueStorage()
            // First, so that a failed write does not leave the id of the user before
            storage.removeItem(key)
            storage.setItem(key, owner)
        },
    }
}

/**
 * Sets a store back to its first state when the user signs out, or when another user or server takes the place. Each
 * store that holds the content of a record (a draft, the target of a dialog, a search text) needs it: a store lives as
 * long as the app, not as long as the user. The saved fields of a `persist` store go back too, so a width of a panel
 * belongs in another store.
 *
 * A `persist` store also lives longer than the app, and the user can change before the store loads again. So the id of
 * its user is saved beside it. Such a store must use the `asyncStorage` of `lib/store`, which has the saved state ready
 * when the store is made.
 *
 *     export const useComposeStore = create<ComposeState>()(set => ({ … }))
 *     resetOnUserChange(useComposeStore)
 *
 * It is not in `lib/store`: the data layer has a store of its own, so the two files would import each other.
 */
export function resetOnUserChange<T>(store: ResettableStore<T>): void {
    const savedOwner = savedOwnerOf(store)
    let hadUser = false

    function followUser(): void {
        const db = currentDb()
        const owner = db === null ? null : `${db.url} ${db.userId}`
        // The first sign-in after a start of the app takes nothing from the user who saved it
        const isReset = hadUser || (owner !== null && savedOwner?.isOther(owner))
        hadUser = owner !== null
        try {
            if (isReset) store.setState(store.getInitialState(), true)
            // Only after a reset that was saved: until then the saved content is of the user before
            if (owner !== null) savedOwner?.save(owner)
        } catch (error) {
            log.error('core.store-reset.owner', error)
        }
    }

    if (store.persist && !store.persist.hasHydrated()) {
        const name = store.persist.getOptions().name
        log.error('core.store-reset', new Error('The store must use asyncStorage of lib/store'), {
            name,
        })
    }
    subscribeDb(followUser)
    followUser()
}
