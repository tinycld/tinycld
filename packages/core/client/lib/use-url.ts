import {
    type NavState,
    type Url,
    type UrlParams,
    urlFromState,
} from '@tinycld/core/client/lib/url-from-state'
import { useActiveParams, useNavigationContainerRef, usePathname, useUnstableGlobalHref } from 'one'
import { useCallback, useRef, useSyncExternalStore } from 'react'

/**
 * The current URL: the one place the app reads it. Use this instead of One's
 * usePathname / useActiveParams / useUnstableGlobalHref / useSegments; biome
 * refuses those imports everywhere but here and in LateLink, which runs before
 * the first page and compares only the path.
 *
 * Why not those hooks: they merge the params of every route on the focused
 * path. A deep-linked URL writes ALL of its params onto every route of the
 * path, and a later navigation updates only the navigator it changes. Close a
 * page that was opened by a link (`/a/notes/NB/NB-1` → `/a/notes/NB`) and the
 * parent routes still carry its param, so the merged params keep reporting the
 * closed page.
 *
 * The focused leaf route is the one route that stays current: every navigation
 * writes the full params of its URL down onto it. So the URL is built from the
 * leaf's params and the focused route names, and pathname, params and href come
 * from one snapshot and cannot disagree.
 *
 * For the params of the route a component is mounted in — which must NOT change
 * when another screen is pushed over it — use One's useParams.
 */

export type { Url, UrlParams } from '@tinycld/core/client/lib/url-from-state'

/**
 * The current URL. Re-renders on every navigation that changes it, and only
 * then: the result keeps its identity while the URL is the same. `P` names the
 * params a caller reads; every value is a string, or a string array for a
 * repeated param or a catch-all segment.
 */
export function useUrl<P extends object = UrlParams>(): Url<P> {
    const navigation = useNavigationContainerRef()
    // Until the navigation container is ready there is no state to read; the
    // route info One computed from the initial URL is right then, because
    // nothing has navigated yet.
    const initial: Url = {
        pathname: usePathname(),
        params: useActiveParams() as UrlParams,
        href: useUnstableGlobalHref(),
    }
    const cache = useRef<{ key: string; url: Url } | null>(null)

    const subscribe = useCallback(
        (onChange: () => void) => {
            const stopReady = navigation.addListener('ready', onChange)
            const stopState = navigation.addListener('state', onChange)
            return () => {
                stopReady()
                stopState()
            }
        },
        [navigation]
    )

    const getSnapshot = () => {
        const url = navigation.isReady()
            ? urlFromState(navigation.getRootState() as unknown as NavState)
            : initial
        const key = JSON.stringify(url)
        if (cache.current?.key !== key) cache.current = { key, url }
        return cache.current.url
    }

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot) as Url<P>
}

/**
 * A reader for the URL the navigation container has committed, for effects and
 * event handlers; null until the container is ready.
 *
 * useUrl reads the container's state, which the container updates in a layout
 * effect after it renders. So a component that MOUNTS as part of a navigation
 * renders once with the URL of the route being left, then again with the new
 * one. By the time that component's effects run, the container has committed,
 * and this reader answers the new URL. Use it where the first render's URL
 * would be taken as a baseline.
 */
export function useReadCommittedUrl(): () => Url | null {
    const navigation = useNavigationContainerRef()
    return useCallback(
        () =>
            navigation.isReady()
                ? urlFromState(navigation.getRootState() as unknown as NavState)
                : null,
        [navigation]
    )
}
