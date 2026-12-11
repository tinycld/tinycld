import { describe, expect, it } from 'vitest'
import { areRoutesLazy } from '../async-routes'

describe('areRoutesLazy', () => {
    const appSetting = { web: 'production', default: false }

    it("follows the app's setting: lazy on the production web export only", () => {
        expect(areRoutesLazy(appSetting, 'web', false)).toBe(true)
        expect(areRoutesLazy(appSetting, 'web', true)).toBe(false)
        expect(areRoutesLazy(appSetting, 'ios', false)).toBe(false)
        expect(areRoutesLazy(appSetting, 'ios', true)).toBe(false)
    })

    it('reads a setting for every platform', () => {
        expect(areRoutesLazy(true, 'web', false)).toBe(true)
        expect(areRoutesLazy(true, 'web', true)).toBe(true)
        expect(areRoutesLazy('development', 'web', true)).toBe(true)
        expect(areRoutesLazy('development', 'web', false)).toBe(false)
        expect(areRoutesLazy(false, 'web', false)).toBe(false)
    })

    it('falls back to the default of a per-platform setting', () => {
        expect(areRoutesLazy({ default: 'production' }, 'web', false)).toBe(true)
        expect(areRoutesLazy({ android: true, default: false }, 'web', false)).toBe(false)
    })

    it('never splits a production native bundle', () => {
        expect(areRoutesLazy(true, 'ios', false)).toBe(false)
        expect(areRoutesLazy(true, 'android', true)).toBe(true)
    })

    it('is false with no setting', () => {
        expect(areRoutesLazy(undefined, 'web', false)).toBe(false)
        expect(areRoutesLazy(null, 'web', false)).toBe(false)
    })
})
