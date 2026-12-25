// @vitest-environment happy-dom
// The first load: which change of the address is a part of it.
import { cleanup, render } from '@testing-library/react'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PageFocus } from '@tinycld/core/client/internal/components/PageFocus'
import { noteLandingStep } from '@tinycld/core/client/internal/lib/landing-step'
import { setPageRegion } from '@tinycld/core/client/internal/lib/page-focus'
import type { HostInstance } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const url = vi.hoisted(() => ({ rendered: '', committed: '' }))
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useUrl: () => ({ pathname: url.rendered, params: {}, href: url.rendered }),
    useReadCommittedUrl: () => () => ({ pathname: url.committed }),
}))
vi.mock('@tinycld/core/client/lib/auth', () => ({ useAuth: () => ({ user: null }) }))

const setRegion = (node: HTMLElement | null) => setPageRegion(node as unknown as HostInstance)
const list = () => h('div', null, h(PageHeading, null, 'List'), h('a', { id: 'row', href: '#' }))

/** `PageFocus` is after the page, as in the root layout. */
const app = (hasPage: boolean) =>
    h('div', null, h('div', { ref: setRegion }, hasPage && list()), h(PageFocus))

afterEach(() => {
    cleanup()
    // The module notes the last element that the user used, and a new document has none
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }))
})

for (const [name, rendered, committed] of [
    ['a landing page', '/landing', '/landing'],
    // One has the outer layout first
    ['the outer layout of the page', '/list/all', '/list'],
] as const) {
    it(`leaves the first press in a list its focus after a start through ${name}`, () => {
        if (rendered === '/landing') noteLandingStep('/landing', '/list/all')
        Object.assign(url, { rendered, committed })
        const { rerender } = render(app(false))
        // Another render of the same address, before the page
        url.rendered = committed
        rerender(app(false))
        Object.assign(url, { rendered: '/list/all', committed: '/list/all' })
        rerender(app(true))
        expect(document.activeElement).toBe(document.body)

        const row = document.getElementById('row')
        row?.focus()
        row?.click()
        Object.assign(url, { rendered: '/list/all/1', committed: '/list/all/1' })
        rerender(app(true))
        expect(document.activeElement).toBe(row)
    })
}
