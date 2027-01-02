import { useEffect, useEffectEvent, useRef, useState } from 'react'

/**
 * What the person sees of a document: the document itself, the text that says why it is not there, or the loader that
 * comes back when the system stops the view.
 */
export type HtmlSurfaceState = 'document' | 'failed' | 'silent' | 'loading'

interface Views {
    /** The view that is on the screen. */
    view: string
    /** The document with its count of "Try again": a new view of a lost one keeps it. */
    run: string
    isFailed: boolean
    isSilent: boolean
}

function stateOf({ isFailed, isSilent }: Views, isDrawn: boolean): HtmlSurfaceState | null {
    if (isFailed) return 'failed'
    if (isSilent) return 'silent'
    return isDrawn ? 'document' : null
}

/** Says when a view shows its document, and calls `onShown` at each change of what the person sees of it. */
export function useShown(views: Views, onShown: ((state: HtmlSurfaceState) => void) | undefined) {
    const { view, run } = views
    const [drawnView, setDrawnView] = useState('')
    const state = stateOf(views, drawnView === view)
    const told = useRef<{ run: string; state: HtmlSurfaceState } | null>(null)
    const tell = useEffectEvent((run: string, state: HtmlSurfaceState | null) => {
        const last = told.current?.run === run ? told.current.state : null
        // The first loader of a run is no news: none for a new document, and none after "Try again"
        const next = state ?? (last && 'loading')
        if (next === null || next === last) return
        told.current = { run, state: next }
        onShown?.(next)
    })
    useEffect(() => {
        tell(run, state)
    }, [state, run])
    return {
        isLoading: state === null,
        onDrawn: () => setDrawnView(view),
    }
}
