// @vitest-environment happy-dom
// The page has no shell and no region, as a public form.
import { cleanup, render } from '@testing-library/react'
import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import {
    expectBack,
    pageChanged,
    setPageReader,
} from '@tinycld/core/client/internal/lib/page-focus'
import { LayerScope } from '@tinycld/core/client/ui/overlay/escape'
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { Fragment, type ReactNode, StrictMode } from 'react'
import { createPortal } from 'react-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { h } from '../../../../tests/element'

const state = { path: '/a', isKnown: true }
const focused = () => document.activeElement
const focusedText = () => focused()?.textContent
const byId = (id: string) => document.getElementById(id) as HTMLElement
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
const next = () => h('button', { key: 'next', id: 'next', 'data-testid': 'next' }, 'Next')
const one = (step: number, props: object = { takesFocusOnMount: false }) =>
    h(ContentHeading, { key: 'title', step, ...props }, `Step ${step}`)

function Layer({ surface }: { surface: HTMLElement }) {
    useLayerFocus({ isActive: true, container: surface })
    return null
}

const drawIn =
    (parent: typeof StrictMode) =>
    (...first: ReactNode[]) => {
        const { rerender } = render(h(parent, null, ...first))
        return (...content: ReactNode[]) => rerender(h(parent, null, ...content))
    }
const show = drawIn(StrictMode)
/** StrictMode closes a new layer one time, and its focus then goes back a frame later. */
const showWithLayer = drawIn(Fragment)

beforeEach(() => {
    Object.assign(state, { path: '/a', isKnown: true })
    setPageReader({ isKnown: () => state.isKnown, readPath: () => state.path })
})

afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }))
})

it('takes the focus when it mounts', () => {
    const draw = show(next())
    byId('next').focus()
    draw(one(1, {}), next())
    expect(focusedText()).toBe('Step 1')
})

it('leaves the focus at the load of the page, and takes it with each other step', () => {
    const draw = show(one(1), next())
    expect(focused()).toBe(document.body)
    byId('next').focus()
    draw(one(1), next())
    expect(focused()).toBe(byId('next'))
    draw(one(2), next())
    expect(focusedText()).toBe('Step 2')
    byId('next').focus()
    draw(one(1), next())
    expect(focusedText()).toBe('Step 1')
})

it('leaves the focus to a field that took it in the same change, and not to the one before', () => {
    const field = (id: string, autoFocus = false) => h('input', { key: id, id, autoFocus })
    const draw = show(one(1), field('stays'))
    byId('stays').focus()
    byId('stays').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    draw(one(2), field('stays'))
    expect(focusedText()).toBe('Step 2')
    draw(one(3), field('stays'), field('new', true))
    expect(focused()).toBe(byId('new'))
})

it('leaves the focus to a new field when a layer closes in the same change', async () => {
    const surface = document.createElement('div')
    surface.innerHTML = '<button id="yes">Yes</button>'
    document.body.append(surface)
    const draw = showWithLayer(one(1), h(Layer, { key: 'layer', surface }))
    byId('yes').click()
    draw(one(2), h('input', { key: 'new', id: 'new', autoFocus: true }))
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(byId('new'))
})

it('waits for the end of a layer, and the opener does not get the focus', async () => {
    const draw = showWithLayer(one(1), next())
    byId('next').focus()
    const surface = document.createElement('div')
    surface.innerHTML = '<button id="yes">Yes</button>'
    document.body.append(surface)
    const layer = () => h(Layer, { key: 'layer', surface })
    draw(one(1), next(), layer())
    byId('yes').click()
    draw(one(2), next(), layer())
    expect(focused()).toBe(byId('yes'))
    surface.remove()
    draw(one(2), next())
    await nextFrame()
    await nextFrame()
    expect(focusedText()).toBe('Step 2')
})

it('gives the focus to the opener when the new content is gone before the layer', async () => {
    const draw = showWithLayer(next())
    byId('next').focus()
    const surface = document.createElement('div')
    surface.innerHTML = '<button id="yes">Yes</button>'
    document.body.append(surface)
    const layer = () => h(Layer, { key: 'layer', surface })
    draw(h(PageHeading, { key: 'page' }, 'Page'), next(), layer())
    draw(h(PageHeading, { key: 'page' }, 'Page'), one(2, {}), next(), layer())
    draw(h(PageHeading, { key: 'page' }, 'Page'), next(), layer())
    surface.remove()
    draw(h(PageHeading, { key: 'page' }, 'Page'), next())
    await nextFrame()
    await nextFrame()
    expect(focused()).toBe(byId('next'))
})

/** A surface that stays in the document after its close, as a sheet that slides out. */
function surfaceOf(id: string) {
    const surface = document.createElement('div')
    surface.id = id
    document.body.append(surface)
    const draw = ({ isOpen = true }: { isOpen?: boolean }, ...content: ReactNode[]) =>
        h(Sheet, { key: id, surface, isOpen }, ...content)
    return draw
}

function Sheet(props: { surface: HTMLElement; isOpen: boolean; children?: ReactNode }) {
    const { surface, isOpen, children } = props
    useLayerFocus({ isActive: isOpen, container: surface })
    return createPortal(h(LayerScope, { isActive: isOpen, onEscape: () => {} }, children), surface)
}

const twoFrames = async () => {
    await nextFrame()
    await nextFrame()
}

it('takes the focus at once in the open layer, and leaves it to the opener at the close', async () => {
    const draw = showWithLayer(next())
    byId('next').focus()
    const sheet = surfaceOf('sheet')
    const yes = () => h('button', { key: 'yes', id: 'yes' }, 'Yes')
    draw(next(), sheet({}, one(1), yes()))
    expect(focused()).toBe(byId('yes'))
    draw(next(), sheet({}, one(2), yes()))
    expect(focusedText()).toBe('Step 2')
    draw(next(), sheet({ isOpen: false }, one(3), yes()))
    await twoFrames()
    expect(focused()).toBe(byId('next'))
})

it('waits in a layer for the end of the one above it', async () => {
    const draw = showWithLayer(next())
    byId('next').focus()
    const [below, above] = [surfaceOf('below'), surfaceOf('above')]
    const ask = () => h('button', { key: 'ask', id: 'ask' }, 'Ask')
    const yes = () => h('button', { key: 'yes', id: 'yes' }, 'Yes')
    draw(next(), below({}, one(1), ask()))
    draw(next(), below({}, one(1), ask()), above({}, yes()))
    draw(next(), below({}, one(2), ask()), above({}, yes()))
    expect(focused()).toBe(byId('yes'))
    draw(next(), below({}, one(2), ask()), above({ isOpen: false }, yes()))
    await twoFrames()
    expect(focusedText()).toBe('Step 2')
})

it('gives the focus to the opener when both layers close before the content got it', async () => {
    const draw = showWithLayer(next())
    byId('next').focus()
    const [below, above] = [surfaceOf('below'), surfaceOf('above')]
    const ask = () => h('button', { key: 'ask', id: 'ask' }, 'Ask')
    const yes = () => h('button', { key: 'yes', id: 'yes' }, 'Yes')
    draw(next(), below({}, one(1), ask()))
    draw(next(), below({}, one(1), ask()), above({}, yes()))
    draw(next(), below({}, one(2), ask()), above({}, yes()))
    draw(next(), below({ isOpen: false }, one(2), ask()), above({ isOpen: false }, yes()))
    await twoFrames()
    expect(focused()).toBe(byId('next'))
})

it('leaves the focus to a field that the user chose, and that closed the layer', async () => {
    const field = () => h('input', { key: 'field', id: 'field' })
    const draw = showWithLayer(one(1), next(), field())
    byId('next').focus()
    const popover = surfaceOf('popover')
    const yes = () => h('button', { key: 'yes', id: 'yes' }, 'Yes')
    draw(one(1), next(), field(), popover({}, yes()))
    draw(one(2), next(), field(), popover({}, yes()))
    byId('field').focus()
    draw(one(2), next(), field())
    await twoFrames()
    expect(focused()).toBe(byId('field'))
})

it('waits below a dialog, also when a menu closes and a field of the dialog has the focus', async () => {
    const draw = showWithLayer(one(1), next())
    byId('next').focus()
    const [dialog, menu] = [surfaceOf('dialog'), surfaceOf('menu')]
    const field = () => h('input', { key: 'field', id: 'field' })
    const row = () => h('button', { key: 'row', id: 'row' }, 'Row')
    draw(one(1), next(), dialog({}, field()))
    draw(one(2), next(), dialog({}, field()))
    draw(one(2), next(), dialog({}, field()), menu({}, row()))
    expect(focused()).toBe(byId('row'))
    draw(one(2), next(), dialog({}, field()), menu({ isOpen: false }, row()))
    await twoFrames()
    expect(focused()).toBe(byId('field'))
    draw(one(2), next(), dialog({ isOpen: false }, field()))
    await twoFrames()
    expect(focused()).toBe(document.querySelector('[role="heading"]'))
})

for (const [name, title] of [
    ['with no other heading', () => null],
    ['with a main heading', () => h(PageHeading, { key: 'page' }, 'Page')],
] as const) {
    it(`keeps the focus when the address changes too, ${name}`, () => {
        const page = (step: number) => [title(), one(step, {}), next()]
        const goTo = (path: string, step: number) => {
            state.path = path
            state.isKnown = false
            draw(...page(step))
            state.isKnown = true
            pageChanged()
        }
        const draw = show(...page(1))
        byId('next').focus()
        byId('next').click()
        goTo('/b', 2)
        expect(focusedText()).toBe('Step 2')
        expectBack()
        goTo('/a', 1)
        expect(focusedText()).toBe('Step 1')
    })
}
