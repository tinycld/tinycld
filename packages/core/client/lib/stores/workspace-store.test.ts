import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { beforeEach, describe, expect, it } from 'vitest'

const saved = () => useWorkspaceStore.getState().lastPackageHref

describe('useWorkspaceStore — lastPackageHref', () => {
    beforeEach(() => useWorkspaceStore.setState({ lastPackageHref: {} }))

    it('keeps one page for each package, the last one', () => {
        const { setLastPackageHref } = useWorkspaceStore.getState()
        setLastPackageHref('trinkets', '/trinkets/abc')
        setLastPackageHref('cogs', '/cogs/xyz')
        setLastPackageHref('trinkets', '/trinkets/def')
        expect(saved()).toEqual({ trinkets: '/trinkets/def', cogs: '/cogs/xyz' })
    })

    it('clears only the page of the named package', () => {
        const { setLastPackageHref, clearLastPackageHref } = useWorkspaceStore.getState()
        setLastPackageHref('trinkets', '/trinkets/abc')
        setLastPackageHref('cogs', '/cogs/xyz')
        clearLastPackageHref('trinkets')
        clearLastPackageHref('gizmos')
        expect(saved()).toEqual({ cogs: '/cogs/xyz' })
    })

    it('saves no open drawer on the device', () => {
        useWorkspaceStore.getState().setDrawerOpen(true)
        useWorkspaceStore.getState().setMoreOpen(true)
        useWorkspaceStore.getState().setNotificationsOpen(true)
        useWorkspaceStore.getState().setLastPackageHref('cogs', '/cogs/xyz')
        const { state } = JSON.parse(localStorage.getItem('tinycld_workspace') ?? '{}')
        expect(state).toEqual({ lastPackageHref: { cogs: '/cogs/xyz' } })
    })
})
