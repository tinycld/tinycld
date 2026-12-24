// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface.native'
import { canPrintHtml, printHtml } from '@tinycld/core/client/lib/print/print-html.native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface WebViewProps {
    source: { html: string }
    scrollEnabled: boolean
    style: { height: number }
    onMessage: (event: { nativeEvent: { data: string } }) => void
    onShouldStartLoadWithRequest: (request: { url: string }) => boolean
}

const device = vi.hoisted(() => ({ views: [] as unknown[], openURL: vi.fn() }))

// Node cannot load the native modules
vi.mock('react-native-webview', () => ({
    WebView: (props: unknown) => {
        device.views.push(props)
        return null
    },
}))
vi.mock('react-native', async () => {
    const { createElement } = await import('react')
    const part = ({ children }: { children?: React.ReactNode }) =>
        createElement('div', null, children)
    return { Linking: { openURL: device.openURL }, Platform: { OS: 'ios' }, Text: part, View: part }
})
vi.mock('@tinycld/core/client/lib/server-address', () => ({
    getResolvedAddress: () => 'https://app.test',
}))

const shown = () => device.views.at(-1) as WebViewProps
const send = (data: string) => act(() => shown().onMessage({ nativeEvent: { data } }))
const message = (value: object) =>
    send(JSON.stringify({ source: 'tinycld-html-surface', ...value }))

// `void`: Vitest calls a function that a hook returns
beforeEach(() => void device.openURL.mockResolvedValue(undefined))
afterEach(() => {
    cleanup()
    device.views.length = 0
    device.openURL.mockReset()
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
