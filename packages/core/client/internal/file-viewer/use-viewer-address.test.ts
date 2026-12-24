// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useViewerAddress } from '@tinycld/core/client/internal/file-viewer/use-viewer-address'
import { afterEach, describe, expect, it } from 'vitest'

afterEach(cleanup)

type Address = Parameters<typeof useViewerAddress>[0]

function show(first: Address) {
    const states: string[] = []
    const view = renderHook(
        (address: Address) => {
            const viewer = useViewerAddress(address)
            states.push(viewer.state)
            return viewer
        },
        { initialProps: first }
    )
    return { ...view, states }
}

/** A stored file. `next` has the answers for the requests of a new address. */
function storedFile(next: (string | null)[]) {
    let asked = 0
    const renew = async () => next[asked++] ?? null
    return { address: { url: 'one', isError: false, renew }, asked: () => asked }
}

const fail = (view: ReturnType<typeof show>) => act(async () => view.result.current.onFail())
const retry = (view: ReturnType<typeof show>) => act(async () => view.result.current.retry())

it('waits for the address, and keeps it when a new one comes', () => {
    const { address } = storedFile([])
    const view = show({ ...address, url: null })
    expect(view.result.current.state).toBe('loading')
    view.rerender(address)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'one' })
    // A video that plays would start again
    view.rerender({ ...address, url: 'two' })
    expect(view.result.current.url).toBe('one')
    view.rerender({ ...address, url: null })
    expect(view.result.current.url).toBe('one')
})

it('takes the newer address that is there, and asks for none', async () => {
    const { address, asked } = storedFile([])
    const view = show(address)
    view.rerender({ ...address, url: 'two' })
    await fail(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'two' })
    expect(asked()).toBe(0)
})

it('asks one time for a new address, and then shows the failure', async () => {
    const { address, asked } = storedFile(['two', 'three'])
    const view = show(address)
    await fail(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'two' })
    // No render between the two addresses showed the failure
    expect(view.states).not.toContain('failed')
    view.rerender({ ...address, url: 'two' })
    await fail(view)
    expect(view.result.current.state).toBe('failed')
    expect(asked()).toBe(1)
})

/** Each way in which an address can come. The number is that of the load that fails next. */
const origins: [string, (load: number) => { given: string; asked: string | null }][] = [
    ['the page gives a new one', load => ({ given: `given ${load}`, asked: null })],
    ['each request gives a new one', load => ({ given: 'one', asked: `asked ${load}` })],
    ['both', load => ({ given: `given ${load}`, asked: `asked ${load}` })],
    ['the two take turns', load => ({ given: `given ${load >> 1}`, asked: `asked ${load}` })],
]

describe.each(origins)('at most two addresses load with no proof (%s)', (_, next) => {
    /** Fails until the card, and gives the number of the loads. */
    async function countLoads(view: ReturnType<typeof show>, address: Address) {
        let load = 0
        while (view.result.current.state === 'ready' && load < 20) {
            load += 1
            const { given, asked } = next(load)
            view.rerender({ ...address, url: given, renew: async () => asked })
            await fail(view)
        }
        expect(view.result.current.state).toBe('failed')
        return load
    }

    it('from the start, and again after a press', async () => {
        const { address } = storedFile([])
        const view = show(address)
        expect(await countLoads(view, address)).toBe(2)
        view.rerender({ ...address, url: 'later' })
        expect(view.result.current.state).toBe('failed')
        await retry(view)
        expect(await countLoads(view, address)).toBe(2)
    })

    it('after a proof', async () => {
        const { address } = storedFile([])
        const view = show(address)
        for (let film = 1; film <= 5; film++) {
            view.rerender({ ...address, url: `film ${film}` })
            await act(async () => view.result.current.onFail('played'))
            expect(view.result.current).toMatchObject({ state: 'ready', url: `film ${film}` })
        }
        expect(await countLoads(view, address)).toBe(2)
    })
})

it('counts a failure that comes two times as one', async () => {
    const { address } = storedFile(['two'])
    const view = show(address)
    const { onFail } = view.result.current
    await act(async () => onFail())
    await act(async () => onFail())
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'two' })
})

it('a card stays while the page has no address', async () => {
    const { address } = storedFile(['two'])
    const view = show(address)
    await fail(view)
    await fail(view)
    view.rerender({ ...address, url: null })
    expect(view.result.current.state).toBe('failed')
})

it('a file that failed waits for a press, also when new addresses come', async () => {
    const { address, asked } = storedFile(['two', 'five'])
    const view = show(address)
    await fail(view)
    view.rerender({ ...address, url: 'two' })
    await fail(view)
    for (const url of ['three', 'four']) {
        view.rerender({ ...address, url })
        expect(view.result.current.state).toBe('failed')
    }
    await retry(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'four' })
    await fail(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'five' })
    expect(asked()).toBe(2)
})

it('shows the failure when no new address comes, or the same one', async () => {
    for (const next of [null, 'one']) {
        const view = show(storedFile([next]).address)
        await fail(view)
        expect(view.result.current.state).toBe('failed')
    }
})

it('loads the same address again after a press, and can then get a new one', async () => {
    const { address, asked } = storedFile([null, 'two'])
    const view = show(address)
    const { key } = view.result.current
    await fail(view)
    await retry(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'one' })
    // Another key: the element that failed must not stay
    expect(view.result.current.key).not.toBe(key)
    await fail(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'two' })
    expect(asked()).toBe(2)
})

it('asks for the address again after a press when the first request failed', async () => {
    const { address } = storedFile(['one'])
    const view = show({ ...address, url: null, isError: true })
    expect(view.result.current.state).toBe('failed')
    await retry(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'one' })
})

it('shows the failure while there is no network, and the file when the network is back', async () => {
    const { address } = storedFile([])
    const view = show({ ...address, url: null, isPaused: true })
    expect(view.result.current.state).toBe('failed')
    view.rerender({ ...address, url: null })
    expect(view.result.current.state).toBe('loading')
    view.rerender(address)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'one' })
})

it('does not wait with no end for a new address while there is no network', async () => {
    let answer = (_: string | null) => {}
    const renew = () =>
        new Promise<string | null>(resolve => {
            answer = resolve
        })
    const address = { url: 'one', isError: false, renew }
    const view = show(address)
    await fail(view)
    expect(view.result.current.state).toBe('loading')
    view.rerender({ ...address, isPaused: true })
    expect(view.result.current.state).toBe('failed')
    // "Try again" while there is still no network
    await retry(view)
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'one' })
    await fail(view)
    expect(view.result.current.state).toBe('failed')

    // The network is back, and the request goes on
    view.rerender({ ...address, isPaused: false })
    await act(async () => answer('two'))
    expect(view.result.current).toMatchObject({ state: 'ready', url: 'two' })
})

it('shows the failure of a shared file at once', async () => {
    const view = show({ url: 'https://files.test/shared', isError: false })
    await fail(view)
    expect(view.result.current.state).toBe('failed')
    await retry(view)
    expect(view.result.current.state).toBe('ready')
})
