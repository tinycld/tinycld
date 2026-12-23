import { createContext, use, useEffect, useRef, useState } from 'react'

/** Says to a screen of a unit test if it has the focus. */
export const ScreenFocus = createContext(true)

type EffectCallback = () => undefined | (() => void)

/**
 * `useFocusEffect` of `one` for a unit test, which has no navigation: `vi.mock('one', () => import(…))`.
 *
 * As in the source of One (`useFocusEffect.ts`), a new callback alone does nothing. One takes the callback again only
 * when `deps` change, and they default to `[]`. It also starts one commit after the mount, when the navigation has
 * loaded.
 */
export function useFocusEffect(effect: EffectCallback, deps: readonly unknown[] = []) {
    const isFocused = use(ScreenFocus)
    const [isLoaded, setLoaded] = useState(false)
    useEffect(() => setLoaded(true), [])

    const kept = useRef({ effect, deps })
    const isNewDeps =
        kept.current.deps.length !== deps.length ||
        kept.current.deps.some((dep, i) => !Object.is(dep, deps[i]))
    if (!isLoaded || isNewDeps) kept.current = { effect, deps }
    const subscribed = kept.current

    useEffect(() => {
        if (isLoaded && isFocused) return subscribed.effect()
    }, [isLoaded, isFocused, subscribed])
}
