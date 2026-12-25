// @vitest-environment happy-dom
import { IsFocusedContext, NavigationContext } from '@react-navigation/native'
import { cleanup, render } from '@testing-library/react'
import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { useCoveredInputProps } from '@tinycld/core/client/ui/overlay/covered'
import { LayerScope } from '@tinycld/core/client/ui/overlay/escape'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { markAsNoUserField } from '@tinycld/core/client/ui/overlay/user-field'
import {
    type ContextType,
    createElement,
    type ReactNode,
    type RefObject,
    useEffect,
    useLayoutEffect,
} from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { pageChanged, pageLoaded, setPageReader, usePageHeading, userActed } from './page-focus'

const { Platform, cursor, input } = vi.hoisted(() => ({
    Platform: { OS: 'ios' },
    cursor: vi.fn(),
    input: { focused: null as object | null },
}))

// Node cannot load its native files
vi.mock('react-native', () => ({
    Platform,
    Text: 'span',
    TextInput: { State: { currentlyFocusedInput: () => input.focused } },
    AccessibilityInfo: {
        sendAccessibilityEvent: (target: HTMLElement) => cursor(target.textContent),
    },
}))

const state = { isKnown: true }

/** Each move of the cursor so far. An event goes out in a frame after the call, also one that waited for a layer. */
function sent() {
    vi.advanceTimersByTime(100)
    return cursor.mock.calls
}

function Heading({ name }: { name: string }) {
    const ref = usePageHeading() as unknown as RefObject<HTMLSpanElement | null>
    return createElement('span', { ref }, name)
}

/** The end of the animation of each screen. */
const ends = new Map<string, () => void>()

/** A page in a stack, which keeps it below another page. */
function screen(name: string, isFocused = true) {
    const navigation = {
        addListener: (_event: string, listener: () => void) => {
            ends.set(name, listener)
            return () => ends.delete(name)
        },
    } as unknown as ContextType<typeof NavigationContext>
    return createElement(
        IsFocusedContext.Provider,
        { key: name, value: isFocused },
        createElement(NavigationContext.Provider, { value: navigation }, h(Heading, { name }))
    )
}

const app = (...pages: ReactNode[]) => h('div', null, ...pages)

/** Shows the pages. The result shows others, and then tells about the change of page, as the shell does. */
function start(...pages: ReactNode[]) {
    const { rerender } = render(app(...pages))
    return (...next: ReactNode[]) => {
        state.isKnown = false
        rerender(app(...next))
        state.isKnown = true
        pageChanged()
    }
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    setPageReader({ isKnown: () => state.isKnown, readPath: () => '' })
})

afterEach(() => {
    cleanup()
    vi.runAllTimers()
    vi.useRealTimers()
    cursor.mockClear()
    input.focused = null
})

it('leaves a push and a pop to iOS, and moves the cursor when the views only change', () => {
    Platform.OS = 'ios'
    const goTo = start(screen('A'))
    goTo(screen('A', false), screen('B'))
    goTo(screen('A'))
    expect(sent()).toEqual([])
    goTo(screen('C'))
    expect(sent()).toEqual([['C']])
})

it('moves the cursor on Android, and again when the screen is at its place', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    expect(sent()).toEqual([])
    goTo(screen('A', false), screen('B'))
    expect(sent()).toEqual([['B']])
    ends.get('B')?.()
    ends.get('B')?.()
    expect(sent()).toEqual([['B'], ['B']])
    goTo(screen('A'))
    expect(sent().at(-1)).toEqual(['A'])
})

it('waits for a heading that comes later', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo()
    expect(sent()).toEqual([])
    goTo(screen('Late'))
    expect(sent()).toEqual([['Late']])
})

it('leaves the cursor to a field that has the focus, also at the end of the animation', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    input.focused = {}
    goTo(screen('B'))
    input.focused = null
    goTo(screen('C'))
    expect(sent()).toEqual([['C']])
    input.focused = {}
    ends.get('C')?.()
    expect(sent()).toEqual([['C']])
})

it('leaves the cursor to a user who works in the page before its heading comes', () => {
    Platform.OS = 'android'
    const { rerender } = render(app(screen('A')))
    state.isKnown = false
    rerender(app())
    state.isKnown = true
    pageChanged()
    userActed()
    rerender(app(screen('Late')))
    expect(sent()).toEqual([])
})

it('counts the heading of the first load as the one that the user knows', () => {
    Platform.OS = 'android'
    state.isKnown = false
    const { rerender } = render(app(screen('A')))
    state.isKnown = true
    pageLoaded()
    rerender(app(screen('A')))
    pageChanged()
    expect(sent()).toEqual([])
})

const step = (value: number, props: object = {}) =>
    h(ContentHeading, { key: 'step', step: value, ...props }, `Step ${value}`)

it('moves the cursor to the heading of new content, and not at the load', () => {
    const first = { takesFocusOnMount: false }
    const { rerender } = render(app(step(1, first)))
    expect(sent()).toEqual([])
    rerender(app(step(2, first)))
    rerender(app(step(2, first)))
    expect(sent()).toEqual([['Step 2']])
})

it('leaves the cursor to a field that took it with the new content, and not to the one before', () => {
    const { rerender } = render(app())
    input.focused = {}
    rerender(app(step(1)))
    expect(sent()).toEqual([['Step 1']])
    const Field = () => {
        useLayoutEffect(() => {
            input.focused = {}
        }, [])
        return null
    }
    rerender(app(step(2), h(Field, { key: 'field' })))
    expect(sent()).toEqual([['Step 1']])
})

it('moves the cursor to the new content, and not to the main heading of the new page', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo(screen('B'), step(1))
    expect(sent()).toEqual([['Step 1']])
    goTo(screen('C'))
    expect(sent().at(-1)).toEqual(['C'])
})

it('moves the cursor at once in an open layer, and not while the layer closes', () => {
    const Sheet = ({ isOpen, children }: { isOpen: boolean; children?: ReactNode }) => {
        useFrontLayer(isOpen, 'root')
        return h(LayerScope, { isActive: isOpen, onEscape: () => {} }, children)
    }
    const first = { takesFocusOnMount: false }
    const sheet = (value: number, isOpen = true) =>
        h(Sheet, { key: 'sheet', isOpen }, step(value, first))
    const { rerender } = render(app(sheet(1)))
    rerender(app(sheet(2)))
    expect(sent()).toEqual([['Step 2']])
    rerender(app(sheet(3, false)))
    expect(sent()).toEqual([['Step 2']])
})

it('leaves the cursor when the content of a page below another one changes', () => {
    const page = (value: number, isFocused: boolean) =>
        createElement(
            IsFocusedContext.Provider,
            { key: 'page', value: isFocused },
            step(value, { takesFocusOnMount: false })
        )
    const { rerender } = render(app(page(1, true)))
    rerender(app(page(1, false)))
    rerender(app(page(2, false)))
    expect(sent()).toEqual([])
    rerender(app(page(2, true)))
    rerender(app(page(3, true)))
    expect(sent()).toEqual([['Step 3']])
})

const Layer = () => {
    useFrontLayer(true, 'root')
    return null
}
const layer = () => h(Layer, { key: 'layer' })

it('waits for the end of a layer above the new content', () => {
    const { rerender } = render(app(layer()))
    rerender(app(layer(), step(1)))
    expect(sent()).toEqual([])
    // Content that is gone before the end of the layer
    rerender(app(layer()))
    rerender(app())
    expect(sent()).toEqual([])
    rerender(app(layer()))
    rerender(app(layer(), step(1)))
    rerender(app(step(1)))
    expect(sent()).toEqual([['Step 1']])
})

it('does not count the focus holder of a layer as a field of the user', () => {
    Platform.OS = 'android'
    const holder = {}
    markAsNoUserField(holder)
    const { rerender } = render(app(layer()))
    rerender(app(layer(), step(1)))
    input.focused = holder
    rerender(app(step(1)))
    expect(sent()).toEqual([['Step 1']])
    const goTo = start(screen('A'))
    goTo(screen('B'))
    expect(sent().at(-1)).toEqual(['B'])
})

it('leaves the cursor when the heading stays', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo(screen('A'))
    expect(sent()).toEqual([])
})

/** The order of native: the view takes the focus at its mount, and JavaScript hears of it some frames later. */
function Field() {
    useCoveredInputProps({ autoFocus: true })
    useEffect(() => {
        const field = {}
        const later = (frames: number) =>
            requestAnimationFrame(() => {
                if (frames === 0) input.focused = field
                else later(frames - 1)
            })
        later(3)
    }, [])
    return null
}
const field = () => h(Field, { key: 'field' })

it.each(['before', 'after'])('leaves the cursor to an autoFocus field %s the heading', place => {
    Platform.OS = 'android'
    const first = { takesFocusOnMount: false }
    const { rerender } = render(app(step(1, first)))
    rerender(app(...(place === 'before' ? [field(), step(2)] : [step(2), field()])))
    expect(sent()).toEqual([])
    // The next step has no field, and its heading gets the cursor
    input.focused = null
    rerender(app(step(3)))
    expect(sent()).toEqual([['Step 3']])
})

it('leaves the cursor to an autoFocus field that comes before the event goes out', () => {
    const { rerender } = render(app())
    rerender(app(step(1)))
    rerender(app(step(1), field()))
    expect(sent()).toEqual([])
})

/** A layer over the page, with a field that asks for the focus. */
const layerWithField = () =>
    h(LayerScope, { key: 'layer-scope', onEscape: () => {} }, h(Layer), field())

it.each([
    ['of new content', () => step(1), 'Step 1'],
    ['of a new page', () => screen('B'), 'B'],
])('gives the heading %s the cursor after a layer with an autoFocus field', (_, below, name) => {
    Platform.OS = 'android'
    const goTo = start()
    goTo(layer())
    goTo(layer(), below())
    goTo(layerWithField(), below())
    expect(sent()).toEqual([])
    // Native takes the focus from a field that goes away
    input.focused = null
    goTo(below())
    expect(sent()).toEqual([[name]])
})

it('leaves the cursor to an autoFocus field of a new page, and of new content under a layer', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo(screen('B'), field())
    ends.get('B')?.()
    expect(sent()).toEqual([])
    input.focused = null
    goTo(screen('C'))
    expect(sent()).toEqual([['C']])
    cursor.mockClear()
    const { rerender } = render(app(layer()))
    rerender(app(layer(), step(1), field()))
    rerender(app(step(1), field()))
    expect(sent()).toEqual([])
})
