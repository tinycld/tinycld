// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface.native'
import { canPrintHtml, printHtml } from '@tinycld/core/client/lib/print/print-html.native'
import { useServersStore } from '@tinycld/core/client/lib/servers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface WebViewProps {
    source: { html: string }
    scrollEnabled: boolean
    nestedScrollEnabled: boolean
    style: { height: number }
    onMessage: (event: { nativeEvent: { data: string } }) => void
    onShouldStartLoadWithRequest: (request: { url: string }) => boolean
    onContentProcessDidTerminate: () => void
    onRenderProcessGone: () => void
}

const device = vi.hoisted(() => ({ views: [] as unknown[], openURL: vi.fn(), mounted: vi.fn() }))

// Node cannot load the native modules
vi.mock('react-native-webview', async () => {
    const { useEffect } = await import('react')
    return {
        WebView: (props: unknown) => {
            device.views.push(props)
            useEffect(() => device.mounted(), [])
            return null
        },
    }
})
vi.mock('react-native', async () => {
    const { createElement } = await import('react')
    const part = ({ children }: { children?: React.ReactNode }) =>
        createElement('div', null, children)
    return { Linking: { openURL: device.openURL }, Platform: { OS: 'ios' }, Text: part, View: part }
})
vi.mock('one', () => ({ One: { Storage: localStorage } }))

const shown = () => device.views.at(-1) as WebViewProps
const send = (data: string) => act(() => shown().onMessage({ nativeEvent: { data } }))
const message = (value: object) =>
    send(JSON.stringify({ source: 'tinycld-html-surface', ...value }))

beforeEach(() => {
    device.openURL.mockResolvedValue(undefined)
    useServersStore.setState({ active: 'https://app.test' })
})
afterEach(() => {
    cleanup()
    device.views.length = 0
    device.openURL.mockReset()
    device.mounted.mockReset()
})

it('takes the height, and scrolls itself only while the height is not that of the document', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    expect(shown().source.html).toContain('src="https://app.test/html-surface.js"')
    expect(shown().scrollEnabled).toBe(true)
    message({ type: 'height', height: 420 })
    expect(shown().style.height).toBe(420)
    expect(shown().scrollEnabled).toBe(false)
    for (const wrong of ['', '{', 'null', '900']) send(wrong)
    expect(shown().style.height).toBe(420)
    message({ type: 'height', height: 1e9 })
    expect(shown().style.height).toBe(100_000)
    expect(shown().scrollEnabled).toBe(true)
    message({ type: 'height', height: 420 })
    expect(shown().scrollEnabled).toBe(false)
    // The document grows with the frame, so the script stopped
    message({ type: 'height', height: 420, isCut: true })
    expect(shown().style.height).toBe(420)
    expect(shown().scrollEnabled).toBe(true)
    // Without it, the `ScrollView` around it takes the gesture on Android
    expect(shown().nestedScrollEnabled).toBe(true)
})

it('takes its script from the new server when the user changes the server', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    act(() => useServersStore.setState({ active: 'https://other.test' }))
    expect(shown().source.html).toContain('src="https://other.test/html-surface.js"')
    expect(shown().source.html).not.toContain('app.test')
})

it('has a new web view when the system ends the process of the old one', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    message({ type: 'height', height: 420 })
    expect(device.mounted).toHaveBeenCalledTimes(1)
    act(() => shown().onContentProcessDidTerminate())
    expect(device.mounted).toHaveBeenCalledTimes(2)
    act(() => shown().onRenderProcessGone())
    expect(device.mounted).toHaveBeenCalledTimes(3)
    expect(shown().style.height).toBe(420)
})

it('shows a text after a document ended three views, until another document comes', () => {
    const { container, rerender } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    for (let lost = 0; lost < 2; lost++) act(() => shown().onContentProcessDidTerminate())
    expect(container.textContent).toBe('')
    act(() => shown().onContentProcessDidTerminate())
    expect(device.mounted).toHaveBeenCalledTimes(3)
    expect(container.textContent).toBe('The document could not be shown.')
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '' }))
    expect(container.textContent).toBe('')
    expect(device.mounted).toHaveBeenCalledTimes(4)
})

it('loads no address, and opens a pressed link outside', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    const loads = (url: string) => shown().onShouldStartLoadWithRequest({ url })
    expect(loads('about:blank')).toBe(true)
    expect(['https://x.test', 'data:text/html,x', 'otherapp://pay', ''].map(loads)).toEqual([
        false,
        false,
        false,
        false,
    ])
    expect(device.openURL).not.toHaveBeenCalled()
    message({ type: 'link', href: 'otherapp://pay' })
    expect(device.openURL).not.toHaveBeenCalled()
    message({ type: 'link', href: 'https://x.test/a' })
    expect(device.openURL).toHaveBeenCalledExactlyOnceWith('https://x.test/a')
})

it('cannot print yet', async () => {
    expect(canPrintHtml).toBe(false)
    await expect(printHtml('<p>x</p>')).rejects.toThrow(
        'Printing is not available on this device yet'
    )
})
