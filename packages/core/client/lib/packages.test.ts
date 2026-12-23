// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { usePackages, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('ferrobase:packages', () => {
    const entry = (name: string, order: number | null, mount: string | null = `/${name}`) => ({
        name,
        version: '1.0.0',
        mount,
        nav: order === null ? null : { label: name.toUpperCase(), icon: 'box', order },
        settings: [],
        help: [],
    })
    return {
        packages: [
            entry('gizmos', 20),
            entry('tools', null),
            entry('cogs', 10),
            entry('pageless', 5, null),
        ],
    }
})

const COGS = { package: 'cogs', label: 'COGS', icon: 'box', href: '/cogs' }
const GIZMOS = { package: 'gizmos', label: 'GIZMOS', icon: 'box', href: '/gizmos' }

describe('useSortedPackages', () => {
    let server: TestServer
    let db: Db

    beforeAll(async () => {
        server = await startCoreServer()
    })
    afterAll(() => server?.stop())

    beforeEach(async () => {
        const { id, token } = await server.signIn()
        const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
        db = openDb({ url: server.url, auth }, id)
    })
    afterEach(() => {
        cleanup()
        db.close()
    })

    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)

    const renderOrder = () =>
        renderHook(() => ({ packages: useSortedPackages(), order: useSavedPackageOrder() }), {
            wrapper,
        })

    it('gives the default order before the choice of the user is there, and with no choice', async () => {
        const { result } = renderOrder()
        expect(result.current.order.isReady).toBe(false)
        expect(result.current.packages).toEqual([COGS, GIZMOS])
        await waitFor(() => expect(result.current.order.isReady).toBe(true))
        expect(result.current.packages).toEqual([COGS, GIZMOS])
    })

    it('gives the same list each time, so an effect that names it does not run again', () => {
        const { result, rerender } = renderOrder()
        const before = result.current.packages
        rerender()
        expect(result.current.packages).toBe(before)
    })

    it('follows the order that the user saved', async () => {
        const { result } = renderOrder()
        await waitFor(() => expect(result.current.order.isReady).toBe(true))
        act(() => result.current.order.setNames(['gizmos', 'gone']))
        await waitFor(() => expect(result.current.packages).toEqual([GIZMOS, COGS]))
        expect(result.current.order.names).toEqual(['gizmos', 'gone'])
    })

    it('gives the default order for a saved value that is no list of names', async () => {
        const { result } = renderHook(
            () => ({
                packages: useSortedPackages(),
                preference: useUserPreference<unknown>('core', 'pkg_order', null),
            }),
            { wrapper }
        )
        await waitFor(() => expect(result.current.preference[2].isReady).toBe(true))
        act(() => result.current.preference[1]({ gizmos: 1 }))
        await waitFor(() => expect(result.current.preference[0]).toEqual({ gizmos: 1 }))
        expect(result.current.packages).toEqual([COGS, GIZMOS])
    })
})

describe('usePackages', () => {
    it('gives each installed package, also one with no page', () => {
        expect(usePackages().map(({ name }) => name)).toEqual([
            'gizmos',
            'tools',
            'cogs',
            'pageless',
        ])
    })
})
