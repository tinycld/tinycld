import { useEffect, useEffectEvent, useRef, useState } from 'react'

/** What the person sees of a document: the document itself, or the text that says why it is not there. */
export type HtmlSurfaceState = 'document' | 'failed' | 'silent'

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

/** Says when a view shows its document, and calls `onShown` one time for each document and each "Try again". */
export function useShown(views: Views, onShown: ((state: HtmlSurfaceState) => void) | undefined) {
    const { view, run } = views
    const [drawnView, setDrawnView] = useState('')
    const state = stateOf(views, drawnView === view)
    const toldRun = useRef('')
    const tell = useEffectEvent((state: HtmlSurfaceState) => onShown?.(state))
    useEffect(() => {
        if (state === null || toldRun.current === run) return
        toldRun.current = run
        tell(state)
    }, [state, run])
    return {
        isLoading: state === null,
        onDrawn: () => setDrawnView(view),
    }
}
