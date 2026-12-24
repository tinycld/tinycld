import { useCallback, useLayoutEffect, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'
import { exemptFromInert } from './inert-siblings'

/**
 * Keeps a surface interactive while a modal layer holds the rest of the app
 * inert, and keeps a press on it from closing the front layer.
 *
 * For a surface in the `notices` host: the toast renderer and the notices of
 * the connection. A layer in the root or the sheet host needs nothing: these
 * hosts are already protected.
 *
 * Spread the returned ref onto the surface's outermost View.
 */
export function useInertExempt() {
    const cleanupRef = useRef<(() => void) | null>(null)

    const ref = useCallback((node: ViewInstance | null) => {
        cleanupRef.current?.()
        cleanupRef.current =
            Platform.OS === 'web' ? exemptFromInert(node as unknown as HTMLElement | null) : null
    }, [])

    useLayoutEffect(() => () => cleanupRef.current?.(), [])

    return ref
}
