import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { LoadPart } from '@tinycld/core/client/file-viewer/types'
import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'

/**
 * A component whose module loads at its first render, with a spinner (or `fallback`) until then. After a failed load it
 * throws to the error boundary above it, and the next mount loads again: `lazy` alone keeps a failure until the app
 * starts again.
 */
export function lazyPart<Props extends object>(
    load: LoadPart<Props>,
    fallback: ReactNode = <LoadingState />
): ComponentType<Props> {
    const make = (): ComponentType<Props> =>
        lazy(async () => {
            try {
                return await load()
            } catch (error) {
                current = make()
                throw error
            }
        })
    let current = make()

    return function LazyPart(props: Props) {
        // Kept for this mount: a failure in another place must not mount this one again
        const [Part] = useState(() => current)
        return (
            <Suspense fallback={fallback}>
                <Part {...props} />
            </Suspense>
        )
    }
}
