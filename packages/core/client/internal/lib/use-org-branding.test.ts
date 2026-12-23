// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

let server: TestServer

// The one environment with accounts and no row, and no client deletes the row
beforeEach(async () => {
    server = await startCoreServer('test-setup')
})

afterEach(async () => {
    cleanup()
    vi.unstubAllGlobals()
    await server.stop()
})

/** The hook for a manager with a connection of their own, after the read. */
async function openBranding() {
    const { id, token } = await server.signIn({ role: 'admin' })
    // `connect` also takes a function that gives the token, so the test needs no sign-in of the client
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)
    const { result } = renderHook(useOrgBranding, { wrapper })
    expect(result.current).toMatchObject({ branding: null, isReady: false })
    await waitFor(() => expect(result.current.isReady).toBe(true))
    const write = vi.spyOn(db.connection, 'write')
    return {
        result,
        /** The operations that went to the server, such as `insert`. */
        operations: () => write.mock.calls.map(([ops]) => ops.map(({ op }) => op).join()),
    }
}

test('the first save makes the row, and the next one changes only its own value', async () => {
    const { result, operations } = await openBranding()
    expect(result.current.branding).toBeNull()
    await act(() => result.current.save({ name: 'Harbor Dental' }))
    await act(() => result.current.save({ brand_color: '#1e40af' }))
    expect(result.current.branding).toMatchObject({
        name: 'Harbor Dental',
        brand_color: '#1e40af',
    })
    expect(operations()).toEqual(['insert', 'update'])
})

test('of two first saves at the same time, the second one becomes an update', async () => {
    const [first, second] = [await openBranding(), await openBranding()]
    await act(async () => {
        await Promise.all([
            first.result.current.save({ name: 'Harbor Dental' }),
            second.result.current.save({ brand_color: '#1e40af' }),
        ])
    })
    const both = { name: 'Harbor Dental', brand_color: '#1e40af' }
    for (const { result } of [first, second]) {
        await waitFor(() => expect(result.current.branding).toMatchObject(both))
    }
    expect([...first.operations(), ...second.operations()].sort()).toEqual([
        'insert',
        'insert',
        'update',
    ])
})

test('a first save works when the row of another manager did not arrive', async () => {
    let isLost = false
    class LossySocket extends WebSocket {
        constructor(url: string) {
            super(url)
            // The first listener, so it runs before the one of the connection
            this.addEventListener('message', event => {
                const { t } = JSON.parse(String(event.data))
                if (t === 'writeResult') isLost = false
                if (isLost && (t === 'change' || t === 'commit')) event.stopImmediatePropagation()
            })
        }
    }
    const other = await openBranding()
    vi.stubGlobal('WebSocket', LossySocket)
    const { result, operations } = await openBranding()
    isLost = true
    await act(() => other.result.current.save({ name: 'Harbor Dental' }))
    await act(() => result.current.save({ brand_color: '#1e40af' }))
    expect(operations()).toEqual(['insert', 'update'])
    const both = { name: 'Harbor Dental', brand_color: '#1e40af' }
    for (const hook of [other.result, result]) {
        await waitFor(() => expect(hook.current.branding).toMatchObject(both))
    }
})

test('a refusal of the server names the field and leaves no row', async () => {
    const { result, operations } = await openBranding()
    await act(async () => {
        await expect(result.current.save({ brand_color: 'teal' })).rejects.toMatchObject({
            code: 'rejected',
            reason: 'color_invalid',
            field: 'brand_color',
        })
    })
    expect(result.current.branding).toBeNull()
    expect(operations()).toEqual(['insert'])
})
