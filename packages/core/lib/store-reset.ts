import { currentDb, subscribeDb } from '@tinycld/core/lib/data'

interface ResettableStore<T> {
    getInitialState(): T
    setState(state: T, replace: true): void
}

/**
 * Sets a store back to its first state when the user signs out, or when another user or server takes the place. Each
 * store that holds the content of a record (a draft, the target of a dialog, a search text) needs it: a store lives as
 * long as the app, not as long as the user. The saved fields of a `persist` store go back too, so a width of a panel
 * belongs in another store.
 *
 *     export const useComposeStore = create<ComposeState>()(set => ({ … }))
 *     resetOnUserChange(useComposeStore)
 *
 * It is not in `lib/store`: the data layer has a store of its own, so the two files would import each other.
 */
export function resetOnUserChange<T>(store: ResettableStore<T>): void {
    let previous = currentDb()
    subscribeDb(() => {
        // The first sign-in after a start of the app takes nothing back: a `persist` store has its saved fields then
        if (previous !== null) store.setState(store.getInitialState(), true)
        previous = currentDb()
    })
}
