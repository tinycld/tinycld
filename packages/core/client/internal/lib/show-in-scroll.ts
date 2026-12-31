import { createContext, type RefObject, useMemo } from 'react'
import type { HostInstance, ScrollViewInstance } from 'react-native'

/**
 * Scrolls a view that is above the visible part of its scroll view into sight. A screen reader gives no cursor to a view
 * that is not in sight. Null outside of a scroll view that can do it, and on web, where the focus scrolls.
 */
export const ShowInScrollContext = createContext<((view: HostInstance) => void) | null>(null)

const ABOVE_PX = 12
/** TalkBack starts its own scroll about 100 ms after the change. */
const HOLD_MS = 500

interface ScrollPort {
    scrollRef: RefObject<ScrollViewInstance | null>
    offset: RefObject<number>
}

let fieldScrolls = 0

/** Call it before the app scrolls to a field. That scroll stays, also directly after a view was shown. */
export function noteFieldScroll(): void {
    fieldScrolls++
}

/**
 * When the pressed button is gone, TalkBack goes to another text and scrolls to it, so the view that was just shown goes
 * out of sight again. Until `HOLD_MS` later each such scroll is taken back. A drag of the user ends that, and so does a
 * scroll of the app to a field, such as the wrong field on an earlier page of a form.
 */
export function showInScroll({ scrollRef, offset }: ScrollPort) {
    let held: { view: HostInstance; until: number; fieldScrolls: number } | null = null

    const bring = (view: HostInstance) => {
        scrollRef.current?.measureInWindow((_x, viewTop) => {
            view.measureInWindow((_viewX, top) => {
                const hidden = viewTop + ABOVE_PX - top
                if (hidden <= 0 || offset.current <= 0) return
                const y = Math.max(0, offset.current - hidden)
                // Without an animation: the cursor of the screen reader comes in the next frame
                scrollRef.current?.scrollTo({ y, animated: false })
            })
        })
    }
    return {
        show: (view: HostInstance) => {
            held = { view, until: Date.now() + HOLD_MS, fieldScrolls }
            bring(view)
        },
        onScrolled: () => {
            if (held === null) return
            if (Date.now() < held.until && held.fieldScrolls === fieldScrolls) bring(held.view)
            else held = null
        },
        onDrag: () => {
            held = null
        },
    }
}

export const useShowInScroll = ({ scrollRef, offset }: ScrollPort) =>
    useMemo(() => showInScroll({ scrollRef, offset }), [scrollRef, offset])
