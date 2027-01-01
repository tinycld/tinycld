import type { PageState } from '@tinycld/core/client/internal/lib/lost-page-state'
import { useNavigationContainerRef } from 'one'
import { useCallback, useRef, useSyncExternalStore } from 'react'

/** The same as on web, from the container: a stack at the root gives no context of `Navigator`. */
export function useRootNavigation() {
    const container = useNavigationContainerRef()
    const subscribe = useCallback(
        (onChange: () => void) => container.addListener('state', onChange),
        [container]
    )
    // The container gives a new object at each read
    const cache = useRef<{ key: string; state: PageState }>(null)
    // The state is absent while the container is not ready, which is also so at the first render of a screen
    const read = () => {
        // Before it is ready, the container reports an error for a read
        const state = (container.isReady() ? container.getRootState() : undefined) as PageState
        const key = JSON.stringify(state) ?? ''
        if (cache.current === null || cache.current.key !== key) cache.current = { key, state }
        return cache.current.state
    }
    const navigation = {
        reset: (state: PageState) =>
            container.reset(state as unknown as Parameters<typeof container.reset>[0]),
    }
    return { state: useSyncExternalStore(subscribe, read, read), navigation }
}
