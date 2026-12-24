import { isSessionStarted, startSession, subscribeSession } from '@tinycld/core/client/lib/session'
import { type ReactNode, useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * For a page that uses the session: it starts it, and shows `children` when it has started. The screens would take "no
 * session yet" for "signed out", and could keep that answer.
 */
export function WithSession({ children }: { children: ReactNode }) {
    const isStarted = useSyncExternalStore(subscribeSession, isSessionStarted, isSessionStarted)
    // A layout effect, so that the page draws with its session before the browser paints
    useLayoutEffect(() => startSession(), [])
    return isStarted ? children : null
}
