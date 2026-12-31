import type { HostInstance, ScrollViewInstance } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { noteFieldScroll, showInScroll } from './show-in-scroll'

const VIEW_TOP = 100
/** Of the heading in the content. */
const HEADING_Y = 200

/** A page that is scrolled to `start`. Each scroll sends its event, as on a device. */
function page(start: number) {
    const offset = { current: start }
    const asked: number[] = []
    const scrollTo = (y: number) => {
        offset.current = y
        shown.onScrolled()
    }
    const measure =
        (top: () => number) => (answer: (x: number, y: number, w: number, h: number) => void) =>
            answer(0, top(), 400, 50)
    const scrollRef = {
        current: {
            measureInWindow: measure(() => VIEW_TOP),
            scrollTo: ({ y }: { y: number }) => {
                asked.push(y)
                scrollTo(y)
            },
        } as unknown as ScrollViewInstance,
    }
    const heading = {
        measureInWindow: measure(() => VIEW_TOP + HEADING_Y - offset.current),
    } as unknown as HostInstance
    const shown = showInScroll({ scrollRef, offset })
    return { ...shown, heading, offset, asked, scrollTo }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('a heading above the visible part comes into sight, with a space above it', () => {
    const { show, heading, asked } = page(400)
    show(heading)
    expect(asked).toEqual([HEADING_Y - 12])
})

test('a heading in sight stays, and so does a page at its start', () => {
    for (const start of [0, 100]) {
        const { show, heading, asked } = page(start)
        show(heading)
        expect(asked).toEqual([])
    }
})

test('the scroll of the screen reader directly after it is taken back', () => {
    const { show, heading, offset, scrollTo } = page(400)
    show(heading)
    vi.advanceTimersByTime(100)
    scrollTo(350)
    expect(offset.current).toBe(HEADING_Y - 12)
})

test('a later scroll stays, and so does each scroll after a drag', () => {
    const late = page(400)
    late.show(late.heading)
    vi.advanceTimersByTime(600)
    late.scrollTo(350)
    expect(late.offset.current).toBe(350)

    const dragged = page(400)
    dragged.show(dragged.heading)
    dragged.onDrag()
    dragged.scrollTo(350)
    expect(dragged.offset.current).toBe(350)
})

// The heading of the page and its wrong field come in one change: an error on an earlier page of a form
test('a scroll of the app to a field stays, and the next heading is held again', () => {
    const { show, heading, offset, scrollTo } = page(400)
    show(heading)
    noteFieldScroll()
    scrollTo(700)
    scrollTo(900)
    expect(offset.current).toBe(900)

    show(heading)
    scrollTo(350)
    expect(offset.current).toBe(HEADING_Y - 12)
})
