import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import type {
    SurfaceId,
    WarmSnapshot,
} from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useEditorSingleton } from './editor-singleton'
import type { EditorStart, LeaveReason, WarmEditorLease } from './types'

const NOBODY: WarmSnapshot = { holder: null, generation: 0, ready: false }
const noSubscription = () => () => {}
const nobody = () => NOBODY

/**
 * The one editor of the app, for one surface at a time. Two surfaces must not have the same `surfaceId`.
 *
 * `onLeave` runs when the surface loses the editor and did not release it. The surface still has the editor then, so it
 * must begin to read its text in that call: the text is gone after it.
 */
export function useWarmEditor(
    surfaceId: SurfaceId,
    options: UseRichEditorOptions,
    onLeave?: (reason: LeaveReason) => void
): WarmEditorLease {
    const singleton = useEditorSingleton()
    // The parts that stay the same while the editor changes. An `acquire` that changed with the editor would run the
    // effects that call it again, without an end.
    const store = singleton?.store
    const surfaceOptions = singleton?.options
    const declareNeed = singleton?.declareNeed

    const latest = useRef({ options, onLeave })
    // React runs each cleanup before the effects. So the cleanup below still has the callback of the old surface when
    // `surfaceId` changes.
    useEffect(() => {
        latest.current = { options, onLeave }
        if (store?.holder() === surfaceId) surfaceOptions?.update(options)
    })

    const acquire = useCallback(
        (start?: EditorStart) => {
            if (!store) return
            if (store.holder() !== surfaceId) {
                surfaceOptions?.begin({ ...latest.current.options, ...start })
            }
            store.acquire(surfaceId, () => latest.current.onLeave?.('displaced'))
            declareNeed?.()
        },
        [store, surfaceOptions, declareNeed, surfaceId]
    )

    const release = useCallback(() => {
        store?.release(surfaceId)
    }, [store, surfaceId])

    useEffect(
        () => () => {
            if (store?.holder() !== surfaceId) return
            latest.current.onLeave?.('unmounted')
            store.release(surfaceId)
        },
        [store, surfaceId]
    )

    const { holder, generation, ready } = useSyncExternalStore(
        store?.subscribe ?? noSubscription,
        store?.getSnapshot ?? nobody
    )
    // The surface is the holder one render before the editor is built for it. Until then the editor is the one of the
    // last holder, with its text.
    const isBuilt = ready && singleton?.resultGeneration === generation
    return {
        isWarm: singleton !== null,
        ready,
        holder,
        acquire,
        release,
        result: holder === surfaceId && isBuilt ? singleton.result : null,
        generation,
    }
}
