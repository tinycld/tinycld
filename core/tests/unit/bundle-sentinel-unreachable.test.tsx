// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tinycld/core/lib/server-address', () => ({
    getResolvedAddress: () => 'https://cloud.example.test',
}))
vi.mock('app-updater', () => ({
    default: {
        getCurrentBundleId: () => 'build-9-android',
        getCurrentBundleHash: () => 'deadbeefcafe',
    },
}))
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))

import { renderHook, waitFor } from '@testing-library/react'
import { useBundleSentinel } from '@tinycld/core/lib/bundle-sentinel'
import { log } from '@tinycld/core/lib/logger'

function renderWithBootAnswer(answer: () => Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn(answer))
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    const info = vi.spyOn(log, 'info').mockImplementation(() => {})
    renderHook(() => useBundleSentinel())
    return { error, info }
}

describe('useBundleSentinel when the server cannot be reached', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('does not report a proxy 530 (origin unreachable) as an error', async () => {
        const { error, info } = renderWithBootAnswer(() =>
            Promise.resolve(new Response('', { status: 530 }))
        )
        await waitFor(() => expect(info).toHaveBeenCalled())
        expect(info).toHaveBeenCalledWith(
            'bundle-sentinel.boot-beacon',
            expect.any(String),
            expect.objectContaining({ reason: expect.stringContaining('530') })
        )
        expect(error).not.toHaveBeenCalled()
    })

    it('does not report an offline device as an error', async () => {
        const { error, info } = renderWithBootAnswer(() =>
            Promise.reject(new TypeError('Network request failed'))
        )
        await waitFor(() => expect(info).toHaveBeenCalled())
        expect(error).not.toHaveBeenCalled()
    })

    it('still reports a server error answer', async () => {
        const { error } = renderWithBootAnswer(() =>
            Promise.resolve(new Response('', { status: 500 }))
        )
        await waitFor(() => expect(error).toHaveBeenCalled())
        expect(error).toHaveBeenCalledWith(
            'bundle-sentinel.boot-beacon',
            expect.any(Error),
            undefined
        )
    })
})
