import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ loadError: new Error('unset') as Error }))

vi.mock('@tinycld/core/lib/packages/derive-components', () => ({
    packageProviders: {
        demo: { load: () => Promise.reject(h.loadError) },
    },
}))

// What Expo's web async-require throws when a chunk's <script> fails to load.
function asyncRequireError() {
    const error = new Error(
        'Loading module https://example.test/_expo/static/js/web/provider-abc.js failed.'
    )
    error.name = 'AsyncRequireError'
    return error
}

async function loadWithFailure(error: Error) {
    h.loadError = error
    vi.resetModules()
    const { log } = await import('@tinycld/core/lib/logger')
    const logError = vi.spyOn(log, 'error').mockImplementation(() => {})
    const { loadPackageProviders } = await import('../provider-loader')
    await expect(loadPackageProviders()).rejects.toBe(error)
    return logError
}

describe('loadPackageProviders', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('leaves a chunk-load failure to the chunk-load recovery, not an error report', async () => {
        const logError = await loadWithFailure(asyncRequireError())
        expect(logError).not.toHaveBeenCalled()
    })

    it('reports any other provider failure as an error', async () => {
        const error = new Error('provider module threw')
        const logError = await loadWithFailure(error)
        expect(logError).toHaveBeenCalledWith('core.packages.provider-load', error)
    })
})
