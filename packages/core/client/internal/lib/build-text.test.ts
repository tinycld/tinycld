import type { BuildIdentity } from '@ferrobase/client/build-identity'
import { builtText, versionText } from '@tinycld/core/client/internal/lib/build-text'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'
import { beforeEach, expect, test, vi } from 'vitest'

const { identity } = vi.hoisted(() => ({ identity: {} as { build: BuildIdentity } }))
vi.mock('ferrobase:packages', () => ({
    get build() {
        return identity.build
    },
}))

const COMMIT = '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567'

function given(app: BuildIdentity['app']) {
    identity.build = {
        app,
        server: { version: '0.1.0' },
        packages: {
            core: { version: '1.2.0', commit: COMMIT },
            shop: { version: '3.0.0', commit: null },
        },
    }
}

beforeEach(() => given({ commit: COMMIT, builtAt: null }))

test('a version has the start of its commit', () => {
    expect(versionText('core')).toBe('1.2.0 (0a1b2c3)')
})

test('a package with no commit has its version only', () => {
    expect(versionText('shop')).toBe('3.0.0')
})

test('core takes the commit of the app when the build had no repository', () => {
    identity.build = {
        ...identity.build,
        packages: { core: { version: '1.2.0', commit: null } },
    }
    expect(versionText('core')).toBe('1.2.0 (0a1b2c3)')
})

test('a package that is not in the build is unknown', () => {
    expect(versionText('mill')).toBe('unknown')
})

test('the day of the build is there only when the build got one', () => {
    expect(builtText()).toBeNull()
    const builtAt = Date.UTC(2026, 11, 26, 12)
    given({ commit: COMMIT, builtAt })
    expect(builtText()).toBe(formatDate(builtAt))
})
