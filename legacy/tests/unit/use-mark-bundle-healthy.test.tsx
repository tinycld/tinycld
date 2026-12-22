// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

// A native rollback writes reverted.json plus error.json (WHY it rolled back),
// and the recovered bundle uploads both via report-bad. Native markHealthy
// deletes error.json, and the healthy mark fires as soon as the provider tree
// commits — before the next foreground re-runs the report. The detail was lost,
// so every report reached the server as the generic fallback (TINYCLD-52).

// Model of the native Store (modules/app-updater/ios/AppUpdaterModule.swift):
// markHealthy removes boot.json + error.json, takeRevertedBundle is read-once and
// pairs reverted.json with whatever error.json still holds.
const store = vi.hoisted(() => ({
    reverted: null as { id: string; hash: string } | null,
    errorDetail: null as string | null,
}))
vi.mock('app-updater', () => ({
    default: {
        getCurrentBundleId: () => 'build-1-ios',
        markBundleHealthy: () => {
            store.errorDetail = null
        },
        takeRevertedBundle: () => {
            const r = store.reverted
            if (!r) return null
            store.reverted = null
            const error = store.errorDetail ?? ''
            store.errorDetail = null
            return { id: r.id, hash: r.hash, error, serverKey: '' }
        },
    },
}))

const address = vi.hoisted(() => ({ resolved: null as string | null }))
vi.mock('@tinycld/core/lib/server-address', () => ({
    getResolvedAddress: () => address.resolved,
    subscribeResolvedAddress: () => () => {},
}))

const fetchCalls = vi.hoisted(() => [] as { url: string; body: Record<string, string> }[])
vi.mock('@tinycld/core/lib/server-fetch', () => ({
    serverFetch: async (url: string, init: { body: string }) => {
        fetchCalls.push({ url, body: JSON.parse(init.body) })
        return new Response('{}', { status: 200 })
    },
}))

vi.mock('@tinycld/core/lib/errors', () => ({ captureException: vi.fn() }))
vi.mock('@tinycld/core/lib/stores/toast-store', () => ({
    useToastStore: { getState: () => ({ addToast: vi.fn() }) },
}))
vi.mock('expo-file-system/legacy', () => ({}))
vi.mock('react-native', () => ({
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
}))

vi.stubGlobal('__DEV__', false)

import { reportRevertedBundle } from '@tinycld/core/lib/use-app-updates'
import { useMarkBundleHealthy } from '../../lib/use-mark-bundle-healthy'

beforeEach(() => {
    fetchCalls.length = 0
    address.resolved = null
    store.reverted = { id: 'build-1-ios', hash: 'HASH' }
    store.errorDetail = 'native rollback: crash-launch counter tripped (launches=1)'
})

test('the native rollback reason reaches report-bad when the healthy mark fires first', async () => {
    // Boot: useAppUpdates runs before the gate resolves the address, so it bails.
    await reportRevertedBundle()
    expect(fetchCalls).toHaveLength(0)

    // The gate resolves and the provider tree commits the healthy mark.
    address.resolved = 'https://srv.test'
    renderHook(() => useMarkBundleHealthy())

    // The next foreground retries the report.
    await reportRevertedBundle()

    await vi.waitFor(() => expect(fetchCalls).toHaveLength(1))
    expect(fetchCalls[0].url).toBe('https://srv.test/api/app/update/report-bad')
    expect(fetchCalls[0].body).toMatchObject({
        id: 'build-1-ios',
        hash: 'HASH',
        error: 'native rollback: crash-launch counter tripped (launches=1)',
    })
})
