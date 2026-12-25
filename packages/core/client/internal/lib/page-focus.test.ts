// @vitest-environment happy-dom
// The orders of events that a spec cannot make at will. `page-focus.spec.ts` has the behavior of the pages.
import { cleanup, render } from '@testing-library/react'
import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import {
    expectBack,
    forgetBack,
    keepPressesOf,
    pageChanged,
    setPageReader,
    setPageRegion,
} from '@tinycld/core/client/internal/lib/page-focus'
import * as pageMoves from '@tinycld/core/client/internal/lib/page-moves'
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import type { ReactNode } from 'react'
import type { HostInstance } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const state = { path: '/a', isKnown: true }
const focused = () => document.activeElement
const byId = (id: string) => document.getElementById(id) as HTMLElement
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
const heading = (text = 'Title') => h(PageHeading, { key: text }, text)
/** The text of the body or of the region can be the one of the heading, so the text of the focused element proves nothing. */
const headingOf = (text: string) =>
    [...document.querySelectorAll('[role="heading"]')].find(
        ({ textContent }) => textContent === text
    )
const link = (id: string) => h('a', { key: id, id, href: `/${id}` }, id)
const setRegion = (node: HTMLElement | null) => setPageRegion(node as unknown as HostInstance)

/** A row of a menu or of a list of choices. */
const ROW = '<div id="row" role="option" tabindex="-1">Row</div>'

const pressKey = (key: string) =>
    focused()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

interface LayerProps {
    container: HTMLElement
    onRestoreFocus?: () => void
}

function Layer({ container, onRestoreFocus }: LayerProps) {
    useLayerFocus({ isActive: true, container, onRestoreFocus })
    return null
}

/** A rail with one button, and the page in its region. */
function showApp(...first: ReactNode[]) {
    const app = (content: ReactNode[], layer?: LayerProps) =>
        h(
            'div',
            null,
            h('button', { id: 'rail' }),
            h('div', { id: 'region', ref: setRegion }, ...content),
            layer && h(Layer, { key: `layer-${layers}`, ...layer })
        )
    let layers = 0
    const { rerender } = render(app(first))
    let shown = first
    return {
        /** Another page, before the shell tells about it. */
        draw: (...content: ReactNode[]) => {
            shown = content
            rerender(app(content))
        },
        /** A layer that is open closes in the same commit. */
        openLayer: (
            surfaceContent = '<button id="row">Row</button>',
            onRestoreFocus?: () => void
        ) => {
            const surface = document.createElement('div')
            surface.innerHTML = surfaceContent
            document.body.append(surface)
            layers++
            rerender(app(shown, { container: surface, onRestoreFocus }))
            return (...content: ReactNode[]) => {
                surface.remove()
                rerender(app(content))
            }
        },
    }
}

function goTo(path: string, app: ReturnType<typeof showApp>, ...content: ReactNode[]) {
    state.path = path
    state.isKnown = false
    app.draw(...content)
    state.isKnown = true
    pageChanged()
}

let user = 0

beforeEach(() => {
    state.path = '/a'
    state.isKnown = true
    setPageReader({ isKnown: () => state.isKnown, readPath: () => state.path })
    keepPressesOf(`user-${user++}`)
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    // The module still knows the last element of this test, and its loss would give the next heading the focus
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }))
})

// First, because the module notes for good that the first load is over
it('moves nothing for a heading of the first load', () => {
    const app = showApp()
    app.draw(heading())
    expect(focused()).toBe(document.body)
})

it('goes from the region to a heading that comes later', () => {
    const app = showApp()
    byId('rail').focus()
    goTo('/b', app)
    expect(focused()).toBe(byId('region'))
    app.draw(heading('Late'))
    expect(focused()).toBe(headingOf('Late'))
    // Without it, a press on a plain text of the page would put the focus on the region
    expect(byId('region').hasAttribute('tabindex')).toBe(false)
})

it('leaves the focus where the user moved it before the heading came', () => {
    const app = showApp()
    goTo('/b', app, link('one'))
    byId('one').focus()
    app.draw(link('one'), heading('Late'))
    expect(focused()).toBe(byId('one'))

    goTo('/c', app)
    byId('rail').focus()
    app.draw(heading('Later'))
    expect(focused()).toBe(byId('rail'))
})

it('goes on from a link that stays when it opens another main heading', () => {
    const app = showApp(link('side'), heading('One'))
    byId('side').focus()
    byId('side').click()
    goTo('/b', app, link('side'), heading('Two'))
    expect(focused()).toBe(headingOf('Two'))
})

it('stays on a link that stays when the main heading stays too', () => {
    const app = showApp(heading('List'), link('row'))
    goTo('/list', app, heading('List'), link('row'))
    byId('row').focus()
    byId('row').click()
    goTo('/list/1', app, heading('List'), link('row'), h('p', { key: 'detail' }, 'Detail'))
    expect(focused()).toBe(byId('row'))
})

it('goes on from a row with no role, which runs its press with no click', () => {
    const row = () => h('div', { key: 'row', id: 'row', tabIndex: 0, 'data-testid': 'row' }, 'Row')
    const app = showApp(row(), heading('One'))
    byId('row').focus()
    pressKey('Enter')
    goTo('/b', app, row(), heading('Two'))
    expect(focused()).toBe(headingOf('Two'))

    expectBack()
    goTo('/a', app, row(), heading('One'))
    expect(focused()).toBe(byId('row'))
})

it('leaves the focus to a user who works in the new page when a heading comes', () => {
    const tab = () => h('button', { key: 'tab', id: 'tab' }, 'Tab')
    const app = showApp(link('one'))
    byId('one').click()
    goTo('/b', app, tab())
    expect(focused()).toBe(byId('region'))
    byId('tab').focus()
    byId('tab').click()
    app.draw(tab(), heading('Detail'))
    expect(focused()).toBe(byId('tab'))
})

// Safari gives a pressed button no focus
it('leaves the focus on the page when a press of the user mounts a heading', () => {
    const tab = () => h('button', { key: 'tab', id: 'tab' }, 'Tab')
    const app = showApp(tab(), heading('List'))
    goTo('/list', app, tab(), heading('List'))
    byId('tab').click()
    ;(focused() as HTMLElement).blur()
    app.draw(tab(), heading('List'), heading('Detail'))
    expect(focused()).toBe(document.body)
})

it('goes to the heading that takes the place of what the user pressed', () => {
    const app = showApp(link('agree'))
    byId('agree').focus()
    byId('agree').click()
    app.draw(heading('Opened'))
    expect(focused()).toBe(headingOf('Opened'))

    const form = () => h('input', { key: 'password', id: 'password' })
    app.draw(form())
    byId('password').focus()
    pressKey('Enter')
    app.draw(heading('Signed in'))
    expect(focused()).toBe(headingOf('Signed in'))
})

for (const [name, field] of [
    ['an editor', () => h('div', { key: 'e', id: 'e', contentEditable: true, tabIndex: 0 })],
    ['a text field', () => h('textarea', { key: 'e', id: 'e' })],
] as const) {
    // The first save replaces the address of a new record, and gives the page its name
    it(`leaves the focus to a user who types in ${name} when a save changes the address`, () => {
        const app = showApp(heading('New'), field())
        byId('e').focus()
        pressKey(' ')
        goTo('/1', app, heading('Named'), field())
        expect(focused()).toBe(byId('e'))
    })
}

for (const [name, content, act] of [
    ['a button', '<button id="row"></button>', () => byId('row').click()],
    ['a row that only a script gives the focus', ROW, () => byId('row').click()],
    ['Enter on such a row', ROW, () => pressKey('Enter')],
    ['Enter in a field', '<input id="row">', () => pressKey('Enter')],
] as const) {
    it(`gives a page that ${name} of a layer opened the focus, and not the opener that stays`, async () => {
        const opener = () => link('opener')
        const app = showApp(heading('One'), opener())
        byId('opener').focus()
        const close = app.openLayer(content)
        byId('row').focus()
        act()
        state.path = '/b'
        pageChanged()
        close(heading('Two'), opener())
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(headingOf('Two'))
    })
}

it('takes the focus from the opener when the page of the row comes after the layer closed', async () => {
    const opener = () => link('opener')
    const app = showApp(heading('One'), opener())
    byId('opener').focus()
    const close = app.openLayer()
    byId('row').click()
    close(heading('One'), opener())
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(byId('opener'))
    goTo('/b', app, heading('Two'), opener())
    expect(focused()).toBe(headingOf('Two'))
})

it('leaves the opener its focus when the row of a layer changes only the detail', async () => {
    const opener = () => link('opener')
    const app = showApp(heading('List'), opener())
    byId('opener').focus()
    const close = app.openLayer()
    byId('row').click()
    state.path = '/b'
    pageChanged()
    close(heading('List'), opener())
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(byId('opener'))
})

for (const [name, answered] of [
    ['"Keep editing"', () => byId('row')],
    // The backdrop is outside the surface
    ['a press beside', () => document.body],
] as const) {
    it(`gives the opener its focus after ${name} in the question that held the page`, async () => {
        const ending = Promise.withResolvers<boolean>()
        const spy = vi.spyOn(pageMoves, 'pageOnItsWay').mockReturnValue(ending.promise)
        const app = showApp(heading('A'))
        byId('rail').focus()
        app.openLayer()(heading('A'))
        await nextFrame()
        await nextFrame()

        spy.mockReturnValue(null)
        ending.resolve(true)
        const answer = app.openLayer()
        answered().dispatchEvent(new Event('pointerdown', { bubbles: true }))
        answered().click()
        answer(heading('A'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(byId('rail'))
    })
}

it('gives the opener of a layer no focus while a page is on its way', async () => {
    const ending = Promise.withResolvers<boolean>()
    const spy = vi.spyOn(pageMoves, 'pageOnItsWay').mockReturnValue(ending.promise)
    const app = showApp(heading('A'))
    byId('rail').focus()
    app.openLayer()(heading('A'))
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(document.body)

    // The user stopped the move
    spy.mockReturnValue(null)
    ending.resolve(false)
    await nextFrame()
    expect(focused()).toBe(byId('rail'))
})

it('gives a way back the pressed link only while it is there', () => {
    const app = showApp(link('one'), link('two'))
    byId('two').click()
    goTo('/b', app, heading('B'))
    expectBack()
    goTo('/a', app, heading('A'), link('one'), link('two'))
    expect(focused()).toBe(byId('two'))

    byId('two').click()
    goTo('/b', app, heading('B'))
    expectBack()
    goTo('/a', app, heading('A'), link('one'))
    expect(focused()).toBe(headingOf('A'))
})

// The copy of a surface that plays its exit, and its backdrop
it('gives a way back no element that is inert', () => {
    const app = showApp(link('one'))
    byId('one').click()
    goTo('/b', app, heading('B'))
    expectBack()
    const copy = h('div', { key: 'copy', inert: true }, link('one'))
    goTo('/a', app, heading('A'), copy)
    expect(focused()).toBe(headingOf('A'))
})

it('does not take a move forward for a way back', () => {
    const app = showApp(link('one'))
    byId('one').click()
    goTo('/café', app, heading('B'))
    // A Back in the query only. The browser gives the path in its encoded form.
    history.replaceState(null, '', '/caf%C3%A9')
    window.dispatchEvent(new PopStateEvent('popstate'))
    goTo('/a', app, heading('A'), link('one'))
    expect(focused()).toBe(headingOf('A'))

    byId('one').click()
    goTo('/b', app, heading('B'))
    // The question of unsaved work, and the user stays
    expectBack()
    forgetBack()
    goTo('/a', app, heading('A'), link('one'))
    expect(focused()).toBe(headingOf('A'))
})

it('gives another user no pressed link', () => {
    const app = showApp(link('one'))
    byId('one').click()
    goTo('/b', app, heading('B'))
    keepPressesOf('another')
    expectBack()
    goTo('/a', app, heading('A'), link('one'))
    expect(focused()).toBe(headingOf('A'))
})

it('waits for the end of a layer, and then moves the focus one time', async () => {
    const app = showApp()
    byId('rail').focus()
    const close = app.openLayer()
    expect(focused()).toBe(byId('row'))
    state.path = '/b'
    pageChanged()
    expect(focused()).toBe(byId('row'))

    const moves: (EventTarget | null)[] = []
    const note = ({ target }: Event) => moves.push(target)
    document.addEventListener('focusin', note)
    close(heading('B'))
    await nextFrame()
    await nextFrame()
    document.removeEventListener('focusin', note)
    expect(moves).toHaveLength(1)
    expect(moves[0]).toBe(headingOf('B'))
})

it('gives the opener its focus when no page changed', async () => {
    const app = showApp(heading('A'))
    byId('rail').focus()
    app.openLayer()(heading('A'))
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(byId('rail'))
})

describe('a layer that closes, and its opener', () => {
    const opener = (props: object = {}) =>
        h('button', { key: 'opener', id: 'opener', ...props }, 'Opener')
    const wrapped = (props: object) => h('div', { key: 'wrap', ...props }, opener())

    /** The page with an opener that has the focus. */
    function showOpener(...above: ReactNode[]) {
        const app = showApp(...above, opener())
        byId('opener').focus()
        return app
    }

    it('leaves the focus on the body when nothing had it before', async () => {
        const app = showApp(heading('A'))
        app.openLayer()(heading('A'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(document.body)
    })

    it('gives the start of the page the focus when the opener is deleted', async () => {
        const app = showOpener(heading('A'))
        app.openLayer()(heading('A'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(headingOf('A'))
    })

    for (const [name, draw, props] of [
        ['is hidden', opener, { style: { display: 'none' } }],
        ['is disabled', opener, { disabled: true }],
        ['is in a hidden part', wrapped, { style: { visibility: 'hidden' } }],
        ['is inert', wrapped, { inert: true }],
        ['is hidden from a screen reader', wrapped, { 'aria-hidden': true }],
    ] as const) {
        it(`gives the start of the page the focus when the opener ${name}`, async () => {
            const app = showApp(heading('A'), draw({}))
            const before = byId('opener')
            before.focus()
            app.openLayer()(heading('A'), draw(props))
            await nextFrame()
            await nextFrame()
            // Another element would only be a deleted opener
            expect(byId('opener')).toBe(before)
            expect(focused()).toBe(headingOf('A'))
        })
    }

    // "Discard" closes both. On a phone both are sheets, which stay in the document while they slide out
    describe.each([
        ['the question first', ['question', 'sheet'] as const],
        ['the sheet first', ['sheet', 'question'] as const],
    ])('a question closes with the sheet below it, %s', (_, order) => {
        type Name = (typeof order)[number]
        type Surfaces = Record<Name, HTMLElement>

        function TwoLayers({ open, surfaces }: { open: readonly Name[]; surfaces: Surfaces }) {
            const [first, second] = order
            useLayerFocus({ isActive: open.includes(first), container: surfaces[first] })
            useLayerFocus({ isActive: open.includes(second), container: surfaces[second] })
            return null
        }

        function mountSurface(content: string) {
            const surface = document.createElement('div')
            surface.innerHTML = content
            document.body.append(surface)
            return surface
        }

        /** The question has the focus. */
        function openBoth() {
            const surfaces = {
                sheet: mountSurface('<input id="field">'),
                question: mountSurface('<button id="discard">Discard</button>'),
            }
            const draw = (...open: Name[]) => h(TwoLayers, { open, surfaces })
            const { rerender } = render(draw('sheet'))
            rerender(draw('sheet', 'question'))
            expect(focused()).toBe(byId('discard'))
            return () => rerender(draw())
        }

        it('gives the start of the page the focus when the opener of the sheet is deleted', async () => {
            const app = showOpener(heading('A'))
            const closeBoth = openBoth()
            app.draw(heading('A'))
            closeBoth()
            await nextFrame()
            await nextFrame()
            expect(focused()).toBe(headingOf('A'))
        })

        it('gives the region the focus when it had it before', async () => {
            const app = showApp()
            goTo('/b', app)
            expect(focused()).toBe(byId('region'))
            openBoth()()
            await nextFrame()
            await nextFrame()
            expect(focused()).toBe(byId('region'))
            // Without it, a browser gives the region no focus. The DOM of this test does.
            expect(byId('region').hasAttribute('tabindex')).toBe(true)
        })
    })

    for (const [when, wait] of [
        ['at once', async () => {}],
        ['after the menu gave the focus back', nextFrame],
    ] as const) {
        /** A row of a menu closes it and opens a dialog. */
        async function openFromMenu() {
            const app = showOpener(heading('A'))
            const closeMenu = app.openLayer()
            if (wait === nextFrame) {
                closeMenu(heading('A'), opener())
                await nextFrame()
                await nextFrame()
            } else byId('row').remove()
            return app.openLayer('<button id="answer">Answer</button>')
        }

        it(`gives the trigger of a menu the focus when a row opened the layer ${when}`, async () => {
            const close = await openFromMenu()
            close(heading('A'), opener())
            await nextFrame()
            await nextFrame()
            expect(focused()).toBe(byId('opener'))
        })

        it(`gives the start the focus when that trigger is deleted, ${when}`, async () => {
            const close = await openFromMenu()
            close(heading('A'))
            await nextFrame()
            await nextFrame()
            expect(focused()).toBe(headingOf('A'))
        })
    }

    it('gives the region the focus on a page with no heading, and then a heading that comes', async () => {
        const app = showOpener()
        app.openLayer()()
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(byId('region'))
        app.draw(heading('Late'))
        expect(focused()).toBe(headingOf('Late'))
    })

    it('leaves the focus to the owner of the layer', async () => {
        const app = showOpener(heading('A'))
        app.openLayer(undefined, () => byId('rail').focus())(heading('A'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(byId('rail'))
    })

    it('leaves the focus to new content that came below the layer', async () => {
        const app = showOpener(heading('A'))
        const close = app.openLayer()
        close(heading('A'), h(ContentHeading, { key: 'sent' }, 'Sent'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(headingOf('Sent'))
    })

    it('moves no focus while a page is on its way, and then only when it does not come', async () => {
        const ending = Promise.withResolvers<boolean>()
        const spy = vi.spyOn(pageMoves, 'pageOnItsWay').mockReturnValue(ending.promise)
        const app = showOpener(heading('A'))
        app.openLayer()(heading('A'))
        await nextFrame()
        await nextFrame()
        expect(focused()).toBe(document.body)

        spy.mockReturnValue(null)
        ending.resolve(false)
        await nextFrame()
        expect(focused()).toBe(headingOf('A'))
    })
})
