// The change of the parameters of the page on the screen, for state that the address holds.
import { useNavigationContainerRef } from 'one'
import { useCallback } from 'react'

export type ParamChanges = Record<string, string | string[] | undefined>

/** `current` with the changes, and with no key that has no value. */
export function withParams(current: object | undefined, changes: ParamChanges) {
    const next = { ...current, ...changes }
    return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))
}

/**
 * `router.setParams` of One, but a key with the value `undefined` leaves the address: One writes it there as the text
 * "undefined", which a reload reads as a value. So the parameters are put in the place of the old ones, not merged.
 * As `setParams`, it changes the focused route and adds no entry to the history.
 */
export function useSetPageParams(): (changes: ParamChanges) => void {
    const container = useNavigationContainerRef()
    return useCallback(
        (changes: ParamChanges) => {
            const navigation = container.current
            if (!navigation) return
            const current = navigation.getCurrentRoute()?.params
            // The ref of the container knows no route, so its type takes no parameters
            navigation.replaceParams(withParams(current, changes) as never)
        },
        [container]
    )
}
