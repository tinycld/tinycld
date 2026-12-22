import { asyncStorage, create, persist } from '@tinycld/core/lib/store'
import { expect, test } from 'vitest'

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
