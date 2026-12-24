// @vitest-environment happy-dom
import { printHtml } from '@tinycld/core/client/lib/print/print-html'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// happy-dom prints nothing and has no pictures and no fonts of a page, so these tests give them to the frame.
// `tests/fixture-pages/rendered-html/` has the print in a real browser.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
})

const frames = () => [...document.querySelectorAll('iframe')]
const answered = async () => {}
const never = () => new Promise<void>(() => {})

/** Starts a print, and gives what the page asked of the browser. */
function start(title: string, decode = answered) {
    const isDone = vi.fn()
    const done = printHtml(`<!doctype html><title>${title}</title><p>x</p>`).then(isDone)
    const view = frames().at(-1)?.contentWindow
    if (!view) throw new Error('no frame')
    const asked: string[] = []
    Object.assign(view, {
        stop: () => asked.push('stop'),
        print: () => asked.push(`print ${document.title}`),
    })
    Object.assign(view.document, {
        images: [{ decode }],
        fonts: { ready: Promise.resolve() },
    })
    return { asked, done, isDone, close: () => view.dispatchEvent(new Event('afterprint')) }
}

it('prints the loaded page, and takes the frame away when the dialog closes', async () => {
    document.title = 'App'
    const { asked, close, done, isDone } = start('Report')
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toEqual(['print Report'])
    expect(frames()).toHaveLength(1)
    expect(isDone).not.toHaveBeenCalled()
    close()
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(frames()).toEqual([])
    expect(document.title).toBe('App')
})

it('stops the load of a picture that never answers before it prints', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { asked } = start('Report', never)
    await vi.advanceTimersByTimeAsync(14_000)
    expect(asked).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    // With the load still open, a browser keeps the print until a load that never ends
    expect(asked).toEqual(['stop', 'print Report'])
    expect(warn).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(frames()).toEqual([])
})

it('ends the first print when a second one comes', async () => {
    const first = start('First', never)
    const second = start('Second')
    await vi.advanceTimersByTimeAsync(1000)
    expect(first.isDone).toHaveBeenCalledOnce()
    expect(first.asked).toEqual([])
    expect(second.asked).toEqual(['print Second'])
    expect(frames()).toHaveLength(1)

    const third = start('Third')
    await vi.advanceTimersByTimeAsync(1000)
    expect(second.isDone).toHaveBeenCalledOnce()
    expect(third.asked).toEqual(['print Third'])
    expect(frames()).toHaveLength(1)
    third.close()
    await vi.advanceTimersByTimeAsync(1)
    expect(frames()).toEqual([])
})
