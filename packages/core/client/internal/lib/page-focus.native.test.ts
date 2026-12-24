// @vitest-environment happy-dom
import { IsFocusedContext, NavigationContext } from '@react-navigation/native'
import { cleanup, render } from '@testing-library/react'
import { type ContextType, createElement, type ReactNode, type RefObject } from 'react'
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
    TextInput: { State: { currentlyFocusedInput: () => input.focused } },
    AccessibilityInfo: {
        sendAccessibilityEvent: (target: HTMLElement) => cursor(target.textContent),
    },
}))

const state = { isKnown: true }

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
    setPageReader({ isKnown: () => state.isKnown, readPath: () => '' })
})

afterEach(() => {
    cleanup()
    cursor.mockClear()
    input.focused = null
})

it('leaves a push and a pop to iOS, and moves the cursor when the views only change', () => {
    Platform.OS = 'ios'
    const goTo = start(screen('A'))
    goTo(screen('A', false), screen('B'))
    goTo(screen('A'))
    expect(cursor).not.toHaveBeenCalled()
    goTo(screen('C'))
    expect(cursor.mock.calls).toEqual([['C']])
})

it('moves the cursor on Android, and again when the screen is at its place', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    expect(cursor).not.toHaveBeenCalled()
    goTo(screen('A', false), screen('B'))
    expect(cursor.mock.calls).toEqual([['B']])
    ends.get('B')?.()
    ends.get('B')?.()
    expect(cursor.mock.calls).toEqual([['B'], ['B']])
    goTo(screen('A'))
    expect(cursor).toHaveBeenLastCalledWith('A')
})

it('waits for a heading that comes later', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo()
    expect(cursor).not.toHaveBeenCalled()
    goTo(screen('Late'))
    expect(cursor.mock.calls).toEqual([['Late']])
})

it('leaves the cursor to a field that has the focus, also at the end of the animation', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    input.focused = {}
    goTo(screen('B'))
    input.focused = null
    goTo(screen('C'))
    input.focused = {}
    ends.get('C')?.()
    expect(cursor.mock.calls).toEqual([['C']])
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
    expect(cursor).not.toHaveBeenCalled()
})

it('counts the heading of the first load as the one that the user knows', () => {
    Platform.OS = 'android'
    state.isKnown = false
    const { rerender } = render(app(screen('A')))
    state.isKnown = true
    pageLoaded()
    rerender(app(screen('A')))
    pageChanged()
    expect(cursor).not.toHaveBeenCalled()
})

it('leaves the cursor when the heading stays', () => {
    Platform.OS = 'android'
    const goTo = start(screen('A'))
    goTo(screen('A'))
    expect(cursor).not.toHaveBeenCalled()
})
