import { describe, expect, it, vi } from 'vitest'

async function importFresh() {
    vi.resetModules()
    return await import('./core-config')
}

describe('core-config', () => {
    it('getCoreConfigOptional returns null before configureCore', async () => {
        const { getCoreConfigOptional } = await importFresh()
        expect(getCoreConfigOptional()).toBeNull()
    })

    it('getCoreConfig throws before configureCore', async () => {
        const { getCoreConfig } = await importFresh()
        expect(() => getCoreConfig()).toThrow(/configureCore must be called/)
    })

    it('stores and returns the registered config', async () => {
        const { configureCore, getCoreConfig, getCoreConfigOptional } = await importFresh()
        configureCore({ brandName: 'Acme', defaultServer: 'https://acme.example' })
        expect(getCoreConfig().brandName).toBe('Acme')
        expect(getCoreConfigOptional()?.defaultServer).toBe('https://acme.example')
    })

    it('throws when configureCore is called twice', async () => {
        const { configureCore } = await importFresh()
        configureCore({ brandName: 'One' })
        expect(() => configureCore({ brandName: 'Two' })).toThrow(/twice/)
    })

    it('__resetCoreConfigForTests lets a test re-run configureCore', async () => {
        const { configureCore, __resetCoreConfigForTests, getCoreConfigOptional } =
            await importFresh()
        configureCore({ brandName: 'First' })
        __resetCoreConfigForTests()
        expect(getCoreConfigOptional()).toBeNull()
        configureCore({ brandName: 'Second' })
        expect(getCoreConfigOptional()?.brandName).toBe('Second')
    })

    it('gives the log level back, and none when it was not given', async () => {
        const { configureCore, __resetCoreConfigForTests, getCoreConfig } = await importFresh()
        configureCore({ brandName: 'TinyCld', logLevel: 'info' })
        expect(getCoreConfig().logLevel).toBe('info')
        __resetCoreConfigForTests()
        configureCore({ brandName: 'TinyCld' })
        expect(getCoreConfig().logLevel).toBeUndefined()
    })
})
