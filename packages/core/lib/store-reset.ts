import { currentDb, subscribeDb } from '@tinycld/core/lib/data'
import { getKeyValueStorage } from '@tinycld/core/lib/key-value-storage'

interface ResettableStore<T> {
    getInitialState(): T
    setState(state: T, replace: true): void
    /** Of a `persist` store. It is not there when the browser blocks site data: then nothing is saved. */
    persist?: { getOptions(): { name?: string } }
}

/** The user whose content a `persist` store saved on this device. Null for a store that saves nothing. */
function savedOwnerOf<T>({ persist }: ResettableStore<T>) {
    const name = persist?.getOptions().name
    if (name === undefined) return null
    const key = `${name}.owner`
    return {
        isOther(owner: string): boolean {
            const saved = getKeyValueStorage().getItem(key)
            return saved !== null && saved !== owner
        },
        save: (owner: string) => getKeyValueStorage().setItem(key, owner),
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
        if (hadUser || (owner !== null && savedOwner?.isOther(owner))) {
            store.setState(store.getInitialState(), true)
        }
        hadUser = owner !== null
        // After the reset: when the app ends between the two, the next start resets again
        if (owner !== null) savedOwner?.save(owner)
    }

    followUser()
    subscribeDb(followUser)
}
