// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface.native'
import { canPrintHtml, printHtml } from '@tinycld/core/client/lib/print/print-html.native'
import { useServersStore } from '@tinycld/core/client/lib/servers'
import { Platform } from 'react-native'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface WebViewProps {
    accessibilityLabel?: string
    source: { html: string }
    focusable: boolean
    scrollEnabled: boolean
    nestedScrollEnabled: boolean
    style: { height: number }
    allowsLinkPreview: boolean
    setSupportMultipleWindows: boolean
    onOpenWindow: (event: { nativeEvent: { targetUrl: string } }) => void
    onMessage: (event: { nativeEvent: { url: string; data: string } }) => void
    onLoadStart: (event: { nativeEvent: { url: string } }) => void
    onLoadEnd?: () => void
    onShouldStartLoadWithRequest: (request: { url: string }) => boolean
    onContentProcessDidTerminate: () => void
    onRenderProcessGone: () => void
}

const device = vi.hoisted(() => ({
    views: [] as unknown[],
    openURL: vi.fn(),
    mounted: vi.fn(),
    announce: vi.fn(),
}))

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
    const web = await import('../../../../tests/react-native-with-class-names')
    return {
        ...web,
        AccessibilityInfo: { announceForAccessibilityWithOptions: device.announce },
        Linking: { openURL: device.openURL },
        Platform: { OS: 'ios' },
    }
})
vi.mock('react-native-svg', () => ({ Svg: 'svg' }))
vi.mock('one', () => ({ One: { Storage: localStorage } }))

const shown = () => device.views.at(-1) as WebViewProps
const send = (data: string, url = 'about:blank') =>
    act(() => shown().onMessage({ nativeEvent: { url, data } }))
const keyOf = (page: string) => /<script nonce="([^"]*)"/.exec(page)?.[1]
/** On Android, where the document is a text in the shell. */
const keyInFrame = () => /&lt;script nonce=&quot;([^&]*)&quot;/.exec(shown().source.html)?.[1]
const message = (value: object, url?: string) => {
    const key = keyOf(shown().source.html)
    send(JSON.stringify({ source: 'tinycld-html-surface', key, ...value }), url)
}

beforeEach(() => {
    device.openURL.mockResolvedValue(undefined)
    useServersStore.setState({ active: 'https://app.test' })
})
afterEach(() => {
    cleanup()
    device.views.length = 0
    device.openURL.mockReset()
    device.mounted.mockReset()
    device.announce.mockReset()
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

function useAndroid() {
    const ios = Platform.OS
    onTestFinished(() => {
        Platform.OS = ios
    })
    Platform.OS = 'android'
}

// `tests/e2e/surface-shell.spec.ts` has the page in a browser.
it('has the document in a frame on Android, and takes its messages', () => {
    useAndroid()
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    const { html } = shown().source
    expect(html).toContain('<iframe sandbox="allow-scripts" srcdoc="')
    expect(html).not.toContain('<p>x</p>')
    const key = keyInFrame()
    message({ type: 'height', height: 420, key }, 'null')
    expect(shown().style.height).toBe(420)
    // The nonce of the relay is not that of the document
    message({ type: 'height', height: 900 }, 'null')
    expect(shown().style.height).toBe(420)
    // The new height gives no new page
    expect(shown().source.html).toBe(html)
})

it('does not load the document again for a new name', () => {
    useAndroid()
    const document = { html: '<p>x</p>', css: '' }
    const { rerender } = render(h(HtmlSurface, document))
    expect(shown().accessibilityLabel).toBe('Document')
    const { source } = shown()
    rerender(h(HtmlSurface, { ...document, ariaLabel: 'Preview of "a" <b>' }))
    expect(shown().accessibilityLabel).toBe('Preview of "a" <b>')
    expect(shown().source).toBe(source)
    expect(device.mounted).toHaveBeenCalledTimes(1)
})

const SILENT = 'This document cannot be shown here. Download it, or open it in a browser.'
const endLoad = async () => {
    act(() => shown().onLoadEnd?.())
    await act(() => vi.advanceTimersByTimeAsync(3000))
}
function useClock() {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
}

it('shows a sentence on Android when the load ended and the document said nothing', async () => {
    useAndroid()
    useClock()
    const { container, rerender } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    act(() => shown().onLoadEnd?.())
    // Only with its key: another page can speak too
    message({ type: 'height', height: 420, key: 'wrong' }, 'null')
    await act(() => vi.advanceTimersByTimeAsync(2999))
    expect(container.textContent).toBe('')
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(container.textContent).toContain(SILENT)
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '' }))
    expect(container.textContent).toBe('')
    expect(device.mounted).toHaveBeenCalledTimes(2)
})

it('gives the document that comes next its own time, also when the end of the old load is late', async () => {
    useAndroid()
    useClock()
    const { container, rerender } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    const old = shown()
    act(() => old.onLoadEnd?.())
    await act(() => vi.advanceTimersByTimeAsync(2000))
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '' }))
    expect(device.mounted).toHaveBeenCalledTimes(2)
    act(() => old.onLoadEnd?.())
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(container.textContent).toBe('')
    await endLoad()
    expect(container.textContent).toContain(SILENT)
})

it('leaves no timer when the view goes away', () => {
    useAndroid()
    useClock()
    const { unmount } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    const before = vi.getTimerCount()
    act(() => shown().onLoadEnd?.())
    expect(vi.getTimerCount()).toBe(before + 1)
    unmount()
    expect(vi.getTimerCount()).toBe(before)
})

it('tells a screen reader on Android that a document cannot be shown', async () => {
    useAndroid()
    useClock()
    const { getByRole, rerender } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    await endLoad()
    expect(getByRole('alert').textContent).toBe(SILENT)
    // Android does nothing for the role
    expect(getByRole('alert').getAttribute('aria-live')).toBe('polite')
    rerender(h(HtmlSurface, { html: '<p>y</p>', css: '' }))
    for (let lost = 0; lost < 3; lost++) act(() => shown().onRenderProcessGone())
    expect(getByRole('alert').textContent).toBe('The document could not be shown.')
    expect(getByRole('alert').getAttribute('aria-live')).toBe('polite')
    expect(device.announce).not.toHaveBeenCalled()
})

it('tells VoiceOver itself that a document could not be shown', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    for (let lost = 0; lost < 3; lost++) act(() => shown().onContentProcessDidTerminate())
    expect(device.announce).toHaveBeenCalledExactlyOnceWith('The document could not be shown.', {
        queue: true,
    })
})

it('gives a view that takes the place of an ended one its own time', async () => {
    useAndroid()
    useClock()
    const { container } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    act(() => shown().onLoadEnd?.())
    await act(() => vi.advanceTimersByTimeAsync(2000))
    act(() => shown().onRenderProcessGone())
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(container.textContent).toBe('')
    expect(device.mounted).toHaveBeenCalledTimes(2)
})

it('shows the sentence when a document spoke, its process ended, and the new view says nothing', async () => {
    useAndroid()
    useClock()
    const { container } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    message({ type: 'height', height: 420, key: keyInFrame() }, 'null')
    act(() => shown().onLoadEnd?.())
    act(() => shown().onRenderProcessGone())
    await endLoad()
    expect(container.textContent).toContain(SILENT)
})

it('loads the document again when the user asks for it below the sentence', async () => {
    useAndroid()
    useClock()
    const { container, getByRole } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    await endLoad()
    fireEvent.click(getByRole('button', { name: 'Try again' }))
    expect(container.textContent).toBe('')
    expect(device.mounted).toHaveBeenCalledTimes(2)
    message({ type: 'height', height: 420, key: keyInFrame() }, 'null')
    await endLoad()
    expect(container.textContent).toBe('')
    expect(shown().style.height).toBe(420)
})

it('keeps a document on Android that told its height, before or after the end of the load', async () => {
    useAndroid()
    useClock()
    const { container } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    act(() => shown().onLoadEnd?.())
    message({ type: 'height', height: 420, key: keyInFrame() }, 'null')
    await act(() => vi.advanceTimersByTimeAsync(3000))
    await endLoad()
    expect(container.textContent).toBe('')
    expect(shown().style.height).toBe(420)
})

it('has the sentence on iOS too, and the document when the user tries again', async () => {
    useClock()
    const { container, getByRole } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    await endLoad()
    expect(container.textContent).toContain(SILENT)
    expect(device.announce).toHaveBeenCalledExactlyOnceWith(SILENT, { queue: true })
    fireEvent.click(getByRole('button', { name: 'Try again' }))
    expect(device.mounted).toHaveBeenCalledTimes(2)
    message({ type: 'height', height: 420 })
    await endLoad()
    expect(container.textContent).toBe('')
    expect(shown().style.height).toBe(420)
})

it('keeps a document whose message waited while the app stood still', async () => {
    useClock()
    const { container } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    act(() => shown().onLoadEnd?.())
    // As after a sleep of the device: the time of a timer is over at once, before the app reads the message
    act(() => void vi.advanceTimersToNextTimer())
    expect(container.textContent).toBe('')
    message({ type: 'height', height: 420 })
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(container.textContent).toBe('')
    expect(shown().style.height).toBe(420)
})

it('has the document itself as the page on iOS', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    expect(shown().source.html).toContain('<p>x</p>')
    expect(shown().source.html).not.toContain('<iframe')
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

it('takes no message of another page', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    message({ type: 'height', height: 420 })
    message({ type: 'height', height: 900 }, 'https://x.test/')
    // A page can also have no origin, and it has the address `null` then, as the document. But it does not know the key.
    message({ type: 'height', height: 900, key: 'wrong' }, 'null')
    message({ type: 'link', href: 'https://x.test/a', key: undefined }, 'null')
    expect(shown().style.height).toBe(420)
    expect(device.openURL).not.toHaveBeenCalled()
    // Android gives the origin of the document and not its address
    message({ type: 'height', height: 430 }, 'null')
    expect(shown().style.height).toBe(430)
})

it('puts a new view in the place of one that loads another page', () => {
    const { container } = render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    const start = (url: string) => act(() => shown().onLoadStart({ nativeEvent: { url } }))
    start('about:blank')
    expect(device.mounted).toHaveBeenCalledTimes(1)
    // Android loads it when the app does not answer in 250 ms
    start('https://x.test/')
    expect(device.mounted).toHaveBeenCalledTimes(2)
    start('HTTP://x.test/')
    start('https://x.test/')
    expect(container.textContent).toBe('The document could not be shown.')
})

it('opens no window and no preview of a link', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    expect(shown().allowsLinkPreview).toBe(false)
    // With false, Android loads the address of a new window in this view
    expect(shown().setSupportMultipleWindows).toBe(true)
    shown().onOpenWindow({ nativeEvent: { targetUrl: 'https://x.test' } })
    expect(device.openURL).not.toHaveBeenCalled()
})

it('has a loader until the height, and tells the silent state and then the document', async () => {
    useClock()
    const onShown = vi.fn()
    const { queryByRole, getByRole } = render(
        h(HtmlSurface, { html: '<p>x</p>', css: '', onShown })
    )
    expect(queryByRole('progressbar', { name: 'Loading' })).not.toBeNull()
    await endLoad()
    expect(queryByRole('progressbar')).toBeNull()
    expect(onShown.mock.calls).toEqual([['silent']])

    fireEvent.click(getByRole('button', { name: 'Try again' }))
    expect(queryByRole('progressbar')).not.toBeNull()
    message({ type: 'height', height: 420 })
    expect(queryByRole('progressbar')).toBeNull()
    expect(onShown.mock.calls).toEqual([['silent'], ['document']])
})

it('tells each time that a stopped view takes the document away, and when it shows again', () => {
    const onShown = vi.fn()
    render(h(HtmlSurface, { html: '<p>x</p>', css: '', onShown }))
    const stop = () => act(() => shown().onContentProcessDidTerminate())
    const draw = () => message({ type: 'height', height: 420 })
    // A view that stops before its document shows takes nothing away
    stop()
    draw()
    expect(onShown.mock.calls).toEqual([['document']])
    stop()
    expect(onShown.mock.calls.slice(1)).toEqual([['loading']])
    draw()
    expect(onShown.mock.calls.slice(2)).toEqual([['document']])
    stop()
    expect(onShown.mock.calls.slice(3)).toEqual([['failed']])
})

it('keeps its view out of the reach of the user while it is blank', () => {
    render(h(HtmlSurface, { html: '<p>x</p>', css: '' }))
    expect(shown().focusable).toBe(false)
    message({ type: 'height', height: 420 })
    expect(shown().focusable).toBe(true)
})

it('tells that a document could not be shown', () => {
    const onShown = vi.fn()
    render(h(HtmlSurface, { html: '<p>x</p>', css: '', onShown }))
    for (let lost = 0; lost < 3; lost++) act(() => shown().onContentProcessDidTerminate())
    expect(onShown.mock.calls).toEqual([['failed']])
})

it('cannot print yet', async () => {
    expect(canPrintHtml).toBe(false)
    await expect(printHtml('<p>x</p>')).rejects.toThrow(
        'Printing is not available on this device yet'
    )
})
