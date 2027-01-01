// A phone has no address bar, and the params of its routes stay in memory. They can hold what the user typed, so at a
// sign-out they leave each screen of the stack, also those under the present one.
//
// The sign-in form takes the signed-in screens off, and a navigator that leaves the screen forgets its state: the pages
// inside a part of the app with it. So the state is kept at that moment, and `forgetRouteParams` puts it back with no
// query params. The next person is then on the same page.

import { withoutQuery } from '@tinycld/core/client/internal/lib/signed-in-pages-router'
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'

interface RouteContainer {
    isReady: () => boolean
    getRootState: () => object | undefined
    resetRoot: (state: never) => void
}

interface StateWithRoutes {
    routes: { key?: string; state?: object }[]
}

// The states of the navigators of the routes of the root, by the key of the route. Each gate of a stack adds to it.
const kept = new Map<string, object>()

function keep(container: RouteContainer): void {
    const root = container.isReady() ? container.getRootState() : undefined
    for (const { key, state } of (root as StateWithRoutes | undefined)?.routes ?? []) {
        if (key !== undefined && state !== undefined) kept.set(key, state)
    }
}

/** Around the signed-in screens. The clean-up of a parent runs before those of the navigators inside it. */
export function KeepPlaces({
    container,
    children,
}: {
    container: RouteContainer
    children: ReactNode
}) {
    useLayoutEffect(() => {
        kept.clear()
        return () => keep(container)
    }, [container])
    return children
}

/** Takes the query params of each route away, and keeps the path. */
export function forgetRouteParams(container: RouteContainer): void {
    const root = container.isReady() ? container.getRootState() : undefined
    if (root !== undefined) container.resetRoot(withoutQuery(root, kept) as never)
}

// The screens of the gate after which another person can be the one who signs in. Also `code` and `enroll`, which the
// same person can see for a new second factor: the gate cannot tell, and that person loses only the query. Not
// `starting` and `unreachable`, which wait for the same session.
const LEAVES: ReadonlySet<string> = new Set(['signIn', 'setup', 'code', 'enroll', 'noServer'])

/**
 * Calls `forget` one time when a signed-in page gives way to one of the `LEAVES`, and not at a start with no session.
 * `screen` is what the gate shows in place of the app, or null while the app is open.
 */
export function useAtSignOut(screen: string | null, forget: (screen: string) => void): void {
    const wasSignedIn = useRef(false)
    const latest = useRef(forget)
    latest.current = forget
    useEffect(() => {
        if (screen === null) {
            wasSignedIn.current = true
            return
        }
        if (!wasSignedIn.current || !LEAVES.has(screen)) return
        wasSignedIn.current = false
        latest.current(screen)
    }, [screen])
}
