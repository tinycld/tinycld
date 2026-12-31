import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { subscribeUsers } from '@tinycld/core/client/lib/session'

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
        forget(owner: string): void {
            const storage = getKeyValueStorage()
            // Another tab can have a new user already
            if (storage.getItem(key) === owner) storage.removeItem(key)
        },
        /** The saved content is of a user of the server `url`. */
        isOf: (url: string) => getKeyValueStorage().getItem(key)?.startsWith(`${url} `) ?? false,
        forgetAll: () => getKeyValueStorage().removeItem(key),
    }
}

/**
 * Sets a store back to its first state when the user signs out, or when another user or server takes the place. Each
 * store that holds the content of a record (a draft, the target of a dialog, a search text) needs it: a store lives as
 * long as the app, not as long as the user. The saved fields of a `persist` store go back too, so a width of a panel
 * belongs in another store.
 *
 * A `persist` store also lives longer than the app, and the user can change before the store loads again. So the id of
 * its user is saved beside it, until the sign-out or until the app learns that the server ended the session. Such a
 * store must use the `asyncStorage` of `lib/store`, which has the saved state ready when the store is made.
 *
 *     export const useComposeStore = create<ComposeState>()(set => ({ … }))
 *     resetOnUserChange(useComposeStore)
 *
 * It is not in `lib/store`: the data layer has a store of its own, so the two files would import each other.
 */
export function resetOnUserChange<T>(store: ResettableStore<T>): void {
    const savedOwner = savedOwnerOf(store)
    // Null at a start of the app too, also when the server did not answer yet: that is no sign-out
    let lastOwner: string | null = null
    let hadUser = false

    function followUser(): void {
        const db = currentDb()
        const owner = db === null ? null : `${db.url} ${db.userId}`
        const before = lastOwner
        lastOwner = owner
        hadUser ||= owner !== null
        // The first sign-in after a start of the app takes nothing from the user who saved it. A new `Db` of the same
        // user takes nothing either: the app connects again after the server refused its version
        const isReset =
            (before !== null && before !== owner) || (owner !== null && savedOwner?.isOther(owner))
        try {
            if (isReset) store.setState(store.getInitialState(), true)
            // Only after a reset that was saved: until then the saved content is of the user before
            if (owner !== null) savedOwner?.save(owner)
            else if (before !== null) savedOwner?.forget(before)
        } catch (error) {
            log.error('core.store-reset.owner', error)
        }
    }

    // The server can end the session while the app is closed, and `followUser` then never sees its user. After it saw one,
    // it does the work, and an owner that is still there is of another tab.
    function followEndedSession(url: string, userId: string | null): void {
        if (userId !== null || hadUser) return
        try {
            if (!savedOwner?.isOf(url)) return
            store.setState(store.getInitialState(), true)
            savedOwner.forgetAll()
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
    if (savedOwner) subscribeUsers(followEndedSession)
}
