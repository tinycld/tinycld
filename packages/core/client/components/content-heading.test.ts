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
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { Fragment, type ReactNode, StrictMode } from 'react'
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
