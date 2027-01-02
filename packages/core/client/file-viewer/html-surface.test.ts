// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import type { DetachedWindowAPI } from 'happy-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

// happy-dom has no sandbox and no policy, so these see only what the app does with a message.
// `tests/e2e/rendered-html.spec.ts` has the frame in a real browser.

const opened = vi.fn()

beforeEach(() => {
    vi.spyOn(window, 'open').mockImplementation(opened)
    // happy-dom loads no script file, and here the frame needs none
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.settings.handleDisabledFileLoadingAsSuccess = true
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    opened.mockReset()
})

function show(html = '<p>x</p>') {
    const view = render(h(HtmlSurface, { html, css: '', ariaLabel: 'Preview of a.stub' }))
    const frame = view.container.querySelector('iframe')
    if (frame === null) throw new Error('no frame')
    const post = (data: unknown, from: Window | null = frame.contentWindow) =>
        act(() => {
            const init = { data, source: from } as MessageEventInit
            window.dispatchEvent(new MessageEvent('message', init))
        })
    /** As the script of the frame, which knows the nonce of its document. */
    const send = (message: object, from?: Window | null) => {
        const key = /<script nonce="([^"]*)"/.exec(frame.srcdoc)?.[1]
        post({ key, ...message }, from)
    }
    return { ...view, frame, post, send }
}

const SURFACE = 'tinycld-html-surface'
const height = (value: unknown) => ({ source: SURFACE, type: 'height', height: value })
const link = (href: unknown) => ({ source: SURFACE, type: 'link', href })

it('has a frame with scripts and nothing else', () => {
    const { frame } = show()
    // With `allow-same-origin` too, a script of the frame could remove the sandbox
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.title).toBe('Preview of a.stub')
})

it('takes the height of its own frame only', () => {
    const { frame, send } = show()
    const start = frame.style.height
    send(height(900), window)
    send(height(900), null)
    expect(frame.style.height).toBe(start)
    send(height(420))
    expect(frame.style.height).toBe('420px')
})

it('takes no message with a wrong shape, and limits the height', () => {
    const { frame, post, send } = show()
    send(height(420))
    // Also one with the right shape and no key: another page can be in the frame
    for (const wrong of [null, 'height', 900, [], {}, height(900)]) post(wrong)
    const wrongHeights = [Number.NaN, Number.POSITIVE_INFINITY, -1, '900', null, undefined]
    for (const wrong of [{ type: 'height', height: 900 }, ...wrongHeights.map(height)]) send(wrong)
    send({ ...height(900), key: 'wrong' })
    expect(frame.style.height).toBe('420px')
    send(height(1e12))
    expect(frame.style.height).toBe('100000px')
})

it('does not keep the height of the last document for another one', () => {
    const { container, frame, send, rerender } = show()
    const start = frame.style.height
    send(height(420))
    send(height(0))
    expect(frame.style.height).toBe('0px')
    send(height(420))
    // It can fail to tell its height, and a document with `vh` would start from the height of the last one
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '', ariaLabel: 'b' }))
    const next = container.querySelector('iframe')
    // A new one: what the old one still says or loads does not count for the next document
    expect(next).not.toBe(frame)
    expect(next?.style.height).toBe(start)
})

it('keeps its frame for a new name of the same document', () => {
    const { container, frame, send, rerender } = show()
    send(height(420))
    rerender(h(HtmlSurface, { html: '<p>x</p>', css: '', ariaLabel: 'Another name' }))
    expect(container.querySelector('iframe')).toBe(frame)
    expect([frame.title, frame.style.height]).toEqual(['Another name', '420px'])
})

it.each(['https://x.test/a', 'HTTP://x.test', 'mailto:a@x.test'])('opens %s outside', href => {
    show().send(link(href))
    expect(opened).toHaveBeenCalledOnce()
    expect(opened.mock.calls[0].slice(1)).toEqual(['_blank', 'noopener'])
})

it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/hosts',
    'blob:https://x.test/1',
    'tel:+123',
    'otherapp://pay',
    'https:x',
    '/a',
    ' https://x.test',
    '',
    7,
    null,
])('does not open %s', href => {
    const { send } = show()
    send(link(href))
    expect(opened).not.toHaveBeenCalled()
})

it('opens one link in a second, also when another one could not open', () => {
    vi.useFakeTimers()
    const { send } = show()
    send(link('otherapp://pay'))
    for (let press = 0; press < 5; press++) send(link('https://x.test/a'))
    expect(opened).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(999)
    send(link('https://x.test/b'))
    expect(opened).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1)
    send(link('https://x.test/c'))
    expect(opened).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
})

it('does not open a link of another window', () => {
    show().send(link('https://x.test'), window)
    expect(opened).not.toHaveBeenCalled()
})

it('has a loader over the frame until the document tells its height', () => {
    const { frame, queryByRole, send } = show()
    expect(queryByRole('progressbar', { name: 'Loading' })).not.toBeNull()
    const start = frame.style.height
    send({ source: SURFACE, type: 'loaded' })
    expect(queryByRole('progressbar')).not.toBeNull()
    expect(frame.style.height).toBe(start)
    send(height(420))
    expect(queryByRole('progressbar')).toBeNull()
})

it('keeps its frame out of the reach of the user while it is blank', () => {
    const { frame, send } = show()
    // For the keys and for a screen reader
    expect(frame.hasAttribute('inert')).toBe(true)
    send(height(420))
    expect(frame.hasAttribute('inert')).toBe(false)
})

it('tells one time for each document that it shows', () => {
    const onShown = vi.fn()
    const document = { html: '<p>x</p>', css: '', onShown }
    const { container, rerender, queryByRole } = render(h(HtmlSurface, document))
    const send = (frame: HTMLIFrameElement | null, value: number) => {
        const key = /<script nonce="([^"]*)"/.exec(frame?.srcdoc ?? '')?.[1]
        const init = { data: { key, ...height(value) }, source: frame?.contentWindow }
        act(() => {
            window.dispatchEvent(new MessageEvent('message', init as MessageEventInit))
        })
    }
    const old = container.querySelector('iframe')
    expect(onShown).not.toHaveBeenCalled()
    send(old, 420)
    send(old, 500)
    expect(onShown.mock.calls).toEqual([['document']])

    rerender(h(HtmlSurface, { ...document, html: '<p>y</p>' }))
    expect(queryByRole('progressbar')).not.toBeNull()
    // The old frame still speaks
    send(old, 420)
    expect(onShown.mock.calls).toEqual([['document']])
    send(container.querySelector('iframe'), 300)
    expect(onShown.mock.calls).toEqual([['document'], ['document']])
})

it('says that images are missing, until another document comes', () => {
    const { container, send, rerender } = show()
    expect(container.textContent).toBe('')
    send({ source: SURFACE, type: 'images-blocked' })
    expect(container.textContent).toBe('Some images are not shown.')
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '', ariaLabel: 'b' }))
    expect(container.textContent).toBe('')
})
