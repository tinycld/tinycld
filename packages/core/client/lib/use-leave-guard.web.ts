// The web half of `useLeaveGuard`. It does not use `useBlocker` of `one`: on web that hears the browser's Back after
// the router has left the screen, restores each move as a Back of one step, and after Discard changes the address of an
// in-app move without the move.
import { type NavigationAction, useNavigation, usePreventRemove } from '@react-navigation/native'
import { useFocusEffect } from 'one'
import { useCallback, useEffect, useState } from 'react'

/** A move that waits for the answer: one of the app, or one of the browser by `delta` entries, negative for Back. */
type Move = { kind: 'action'; action: NavigationAction } | { kind: 'browser'; delta: number }

/**
 * Asks before a dirty editor is left: a move inside the app that removes it, the browser's Back and Forward, a reload
 * and a closed tab. A move that keeps the editor mounted with its draft asks nothing. `isConfirming` is true while a
 * move waits for the answer; `discard` makes the move and `cancel` drops it.
 */
export function useLeaveGuard(isDirty: boolean) {
    // The move that waits, and whether the user let it go: local UI state
    const [held, setHeld] = useState<Move | null>(null)
    const [leaving, setLeaving] = useState<Move | null>(null)
    const navigation = useNavigation()
    const guarding = isDirty && leaving === null

    usePreventRemove(guarding, ({ data }) => setHeld({ kind: 'action', action: data.action }))
    useBrowserGuard(guarding, navigation, setHeld)
    // The move goes after the render that turned the guard off, or the guard would hold it again. This effect must stay
    // below `usePreventRemove`, so that it runs after the effect of that hook.
    useEffect(() => {
        if (leaving === null) return
        if (leaving.kind === 'browser') window.history.go(leaving.delta)
        // The `source` as held, also when it is absent: the dispatch of a screen adds the key of its own route, which
        // the navigator above does not know, so it would do nothing
        else navigation.dispatch({ ...leaving.action, source: leaving.action.source })
    }, [leaving, navigation])
    // A move that kept the screen mounted turns the guard on again at the return
    useFocusEffect(useCallback(() => setLeaving(null), []))

    return {
        isConfirming: held !== null,
        cancel: () => setHeld(null),
        discard: () => {
            setLeaving(held)
            setHeld(null)
        },
    }
}

// A browser with no Navigation API cannot say where a move went: there Back and Forward ask nothing
function useBrowserGuard(
    isArmed: boolean,
    navigation: { isFocused: () => boolean },
    hold: (move: Move) => void
) {
    useEffect(() => {
        if (!isArmed) return
        const api = 'navigation' in window ? window.navigation : undefined
        const own = api?.currentEntry?.key
        // The steps of a move that the guard now takes back
        let restoring: number | null = null

        // A capture listener at the target runs before each other listener, also before the older one of the router
        const onPopState = (event: PopStateEvent) => {
            if (restoring !== null) {
                event.stopImmediatePropagation()
                hold({ kind: 'browser', delta: restoring })
                restoring = null
                return
            }
            const now = api?.currentEntry
            if (!api || !now || now.key === own || !navigation.isFocused()) return
            const from = api.entries().find(entry => entry.key === own)?.index
            if (from === undefined) return
            event.stopImmediatePropagation()
            restoring = now.index - from
            window.history.go(-restoring)
        }
        const onUnload = (event: BeforeUnloadEvent) => event.preventDefault()

        window.addEventListener('popstate', onPopState, { capture: true })
        window.addEventListener('beforeunload', onUnload)
        return () => {
            window.removeEventListener('popstate', onPopState, { capture: true })
            window.removeEventListener('beforeunload', onUnload)
        }
    }, [isArmed, navigation, hold])
}
