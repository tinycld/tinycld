import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'
import { expect, onTestFinished, test, vi } from 'vitest'

interface State {
    width: number
    isOpen: boolean
}

const makeStore = () =>
    create<State>()(
        persist((): State => ({ width: 200, isOpen: false }), {
            name: 'store_test',
            storage: asyncStorage,
            partialize: state => ({ width: state.width }),
        })
    )

test('a new start of the app reads the saved fields, and only those', () => {
    makeStore().setState({ width: 320, isOpen: true })
    expect(makeStore().getState()).toEqual({ width: 320, isOpen: false })
})

test('a store works, and saves nothing, when the browser blocks site data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const blocked = vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
        throw new Error('The operation is insecure.')
    })
    onTestFinished(() => {
        warn.mockRestore()
        blocked.mockRestore()
    })
    vi.resetModules()
    const store = await import('@tinycld/core/client/lib/store')
    const useWidth = store.create<{ width: number }>()(
        store.persist((): { width: number } => ({ width: 200 }), {
            name: 'blocked_test',
            storage: store.asyncStorage,
        })
    )
    useWidth.setState({ width: 320 })
    expect(useWidth.getState().width).toBe(320)
})
