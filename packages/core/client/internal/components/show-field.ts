import { noteFieldScroll } from '@tinycld/core/client/internal/lib/show-in-scroll'
import { type RefObject, useEffect } from 'react'
import {
    type HostInstance,
    Platform,
    type ScrollViewInstance,
    type ViewInstance,
} from 'react-native'

const LABEL_PX = 40

/** The room above a control, so that its label is in sight. Less in a low view, where the control itself comes first. */
export const roomAbove = (viewHeight: number, controlHeight: number): number =>
    Math.min(LABEL_PX, Math.max(0, viewHeight - controlHeight))

type Show = (control: HostInstance) => void

const scrollViews = new Set<Show>()

/** On a phone, scrolls the scroll view around `control` until the control is in view. One that is in view stays there. */
export function showField(control: HostInstance): void {
    for (const show of scrollViews) show(control)
}

interface ShowOptions {
    /** The view that measures what the user sees of the scroll view, when this is not the scroll view itself. */
    hostRef?: RefObject<ViewInstance | null>
    /** The part of the host that the keyboard covers. */
    overlap?: number
    isOff?: boolean
}

/** Lets `showField` scroll this scroll view. The browser does it itself, so this is for a phone only. */
export function useShowsField(
    scrollRef: RefObject<ScrollViewInstance | null>,
    { hostRef, overlap = 0, isOff = false }: ShowOptions = {}
): void {
    useEffect(() => {
        if (Platform.OS === 'web' || isOff) return
        const show: Show = control => {
            const scroll = scrollRef.current
            const content = scroll?.getInnerViewRef()
            const host = hostRef?.current ?? scroll?.getNativeScrollRef()
            if (!scroll || !content || !host || !content.contains(control)) return
            host.measureInWindow((_x, viewTop, _width, viewHeight) => {
                control.measureInWindow((_controlX, top, _controlWidth, height) => {
                    const seen = viewHeight - overlap
                    if (top >= viewTop && top + height <= viewTop + seen) return
                    control.measureLayout(content, (_left, y) => {
                        const next = Math.max(0, y - roomAbove(seen, height))
                        noteFieldScroll()
                        scroll.scrollTo({ y: next, animated: true })
                    })
                })
            })
        }
        scrollViews.add(show)
        return () => {
            scrollViews.delete(show)
        }
    }, [scrollRef, hostRef, overlap, isOff])
}
