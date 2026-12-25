// The web half of `useLeaveGuard`. `useBlocker` of `one` only holds the moves of links here. Its other parts are not
// used: it hears the browser's Back after `one` has left the screen, restores each move as a Back of one step, and its
// `proceed` changes the address without the move.
import { type NavigationAction, useNavigation, usePreventRemove } from '@react-navigation/native'
import { forgetBack } from '@tinycld/core/client/internal/lib/page-focus'
import { guardBack } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Href, useBlocker, useFocusEffect } from 'one'
import { useCallback, useEffect, useState } from 'react'

/**
 * A move that waits for the answer: one that removes the editor, one of a link to another address, or one of the browser
 * by `delta` entries, negative for Back.
 */
type Move =
    | { kind: 'action'; action: NavigationAction }
    | { kind: 'link'; href: string }
    | { kind: 'browser'; delta: number }

/**
 * Asks before a dirty editor is left: a link, a move that removes it, the browser's Back and Forward, a reload and a
 * closed tab. `isConfirming` is true while a move waits for the answer; `discard` makes the move and `cancel` drops it.
 */
export function useLeaveGuard(isDirty: boolean) {
    // The move that waits, and whether the user let it go: local UI state
    const [held, setHeld] = useState<Move | null>(null)
    const [leaving, setLeaving] = useState<Move | null>(null)
    const navigation = useNavigation()
    const guarding = isDirty && leaving === null

    // A link and `openPage` keep the editor in the history but unmount it, so no removal is seen
    const blocker = useBlocker(() => guarding && !isBrowserMove() && !isParamWrite())
    useEffect(trackAddressWrites, [])
    const link =
        blocker.state === 'blocked' && isElsewhere(blocker.location) ? blocker.location : null
    const move: Move | null = held ?? (link === null ? null : { kind: 'link', href: link })
    // A write of the present address is no move. `useBlocker` has dropped it, and only `reset` lets it see the next one
    useEffect(() => {
        if (blocker.state === 'blocked' && link === null) blocker.reset()
    }, [blocker, link])

    usePreventRemove(guarding, ({ data }) => setHeld({ kind: 'action', action: data.action }))
    useBrowserGuard(guarding, navigation, setHeld)
    // The move goes after the render that turned the guard off, or the guard would hold it again. This effect must stay
    // below `usePreventRemove`, so that it runs after the effect of that hook.
    useEffect(() => {
        if (leaving === null) return
        if (leaving.kind === 'browser') window.history.go(leaving.delta)
        // A held `replace` goes as a push: `one` does not say which of the two it held
        else if (leaving.kind === 'link') openPage(leaving.href as Href)
        // The `source` as held, also when it is absent: the dispatch of a screen adds the key of its own route, which
        // the navigator above does not know, so it would do nothing
        else navigation.dispatch({ ...leaving.action, source: leaving.action.source })
    }, [leaving, navigation])
    // A move that kept the screen mounted turns the guard on again at the return
    useFocusEffect(useCallback(() => setLeaving(null), []))

    return {
        isConfirming: move !== null,
        cancel: () => {
            forgetBack()
            blocker.reset?.()
            setHeld(null)
        },
        discard: () => {
            blocker.reset?.()
            setLeaving(move)
            setHeld(null)
        },
    }
}

// `useBlocker` hears `popstate` too, and answers each one with a step forward, also the one that the guard below holds:
// the two then move the history to and fro without end. `window.event` is the only way to say which call it is
function isBrowserMove() {
    return window.event?.type === 'popstate'
}

// The address that a `replaceState` is writing now
let replacing: string | URL | null = null
let isTracking = false

// Put around the `replaceState` of `useBlocker`, which asks about each write and gives no way to know the one that it
// asks about. It stays: a later wrapper can be around it
function trackAddressWrites() {
    if (isTracking) return
    isTracking = true
    const replace = window.history.replaceState.bind(window.history)
    window.history.replaceState = (state, unused, url) => {
        replacing = url ?? null
        try {
            replace(state, unused, url)
        } finally {
            replacing = null
        }
    }
}

// A screen writes its view in the parameters of its own address: the editor stays. A link asks `useBlocker` before it
// writes an address, so it is held also when only its parameters differ
function isParamWrite() {
    if (replacing === null) return false
    return new URL(replacing, window.location.href).pathname === window.location.pathname
}

function isElsewhere(href: string) {
    return new URL(href, window.location.href).href !== window.location.href
}

// A browser with no Navigation API cannot say where a move went: there the browser's own Back and Forward ask nothing.
// The Back of the app asks in each browser, before it moves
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
        // To the entry by its key: a number of steps is wrong when another move of the user is on its way
        const restore = () => {
            if (!api || own === undefined) return
            const { committed, finished } = api.traverseTo(own)
            // Another move can end this one, and its `popstate` then asks for the return again
            committed?.catch(() => {})
            finished?.catch(() => {})
        }

        // A capture listener at the target runs before the other listeners, also before the older ones of `one`
        const onPopState = (event: PopStateEvent) => {
            const now = api?.currentEntry
            const from = api?.entries().find(entry => entry.key === own)?.index
            const delta = now && from !== undefined ? now.index - from : 0
            if (restoring !== null) {
                event.stopImmediatePropagation()
                if (delta !== 0) {
                    // A further move of the user came before the return: go again, and hold the longer move
                    if (Math.abs(delta) > Math.abs(restoring)) restoring = delta
                    restore()
                    return
                }
                hold({ kind: 'browser', delta: restoring })
                restoring = null
                return
            }
            if (delta === 0 || !navigation.isFocused()) return
            event.stopImmediatePropagation()
            restoring = delta
            restore()
        }
        const onUnload = (event: BeforeUnloadEvent) => event.preventDefault()

        const unguardBack = guardBack(() => {
            if (!navigation.isFocused()) return false
            hold({ kind: 'browser', delta: -1 })
            return true
        })

        window.addEventListener('popstate', onPopState, { capture: true })
        window.addEventListener('beforeunload', onUnload)
        return () => {
            unguardBack()
            window.removeEventListener('popstate', onPopState, { capture: true })
            window.removeEventListener('beforeunload', onUnload)
        }
    }, [isArmed, navigation, hold])
}
