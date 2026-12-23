import { useSearchPaletteStore } from '@tinycld/core/client/internal/lib/stores/search-palette-store'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

describe('useSearchPaletteStore', () => {
    beforeEach(() => {
        useSearchPaletteStore.getState().close()
    })

    it('opens seeded with the current package as a chip', () => {
        useSearchPaletteStore.getState().open('gizmos')
        const state = useSearchPaletteStore.getState()
        expect(state.isOpen).toBe(true)
        expect(state.text).toBe('gizmos: ')
    })

    it('opens with empty text when no package is active', () => {
        useSearchPaletteStore.getState().open(null)
        expect(useSearchPaletteStore.getState().text).toBe('')
    })

    it('resets text and selection on close', () => {
        const store = useSearchPaletteStore.getState()
        store.open('gizmos')
        store.setText('gizmos: budget')
        store.setSelectedRowId('m1')
        store.close()
        const state = useSearchPaletteStore.getState()
        expect(state.isOpen).toBe(false)
        expect(state.text).toBe('')
        expect(state.selectedRowId).toBeNull()
    })

    it('clears the selection when the text changes', () => {
        const store = useSearchPaletteStore.getState()
        store.open(null)
        store.setSelectedRowId('m1')
        store.setText('budget')
        expect(useSearchPaletteStore.getState().selectedRowId).toBeNull()
    })

    it('keeps the selection when set explicitly', () => {
        const store = useSearchPaletteStore.getState()
        store.open(null)
        store.setText('budget')
        store.setSelectedRowId('d1')
        expect(useSearchPaletteStore.getState().selectedRowId).toBe('d1')
    })
})

describe('the next user', () => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer()
        setActiveServer(server.url)
    })

    afterAll(async () => {
        setActiveServer(null)
        await server?.stop()
    })

    it('does not see the text of the last one', async () => {
        await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
        useSearchPaletteStore.getState().open('gizmos')
        useSearchPaletteStore.getState().setText('gizmos: budget')
        await currentSession()?.auth.signOut()
        expect(useSearchPaletteStore.getState()).toMatchObject({ isOpen: false, text: '' })
    })
})
