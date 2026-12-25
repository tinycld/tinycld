import {
    APP_PREFIX,
    activePackageFromPathname,
    appHref,
    CONNECT_HREF,
    isPublicPath,
    isSetupStepPath,
    packageHref,
    packageReturnHref,
    useOrgHref,
} from '@tinycld/core/client/lib/org-routes'
import { describe, expect, it, vi } from 'vitest'

// The two forms of a mount: the one that the build gives today, and the one below the prefix of the app
vi.mock('ferrobase:packages', () => ({
    packages: [
        { name: 'gizmos', mount: '/gizmos' },
        { name: 'cogs', mount: '/a/cogs' },
        { name: 'cogs-extra', mount: '/a/cogs/extra' },
        { name: 'pageless', mount: null },
    ],
}))

describe('appHref', () => {
    it('prefixes a path', () => {
        expect(appHref('gizmos')).toBe('/a/gizmos')
        expect(appHref('settings/personal')).toBe('/a/settings/personal')
    })

    it('maps the empty path to the bare prefix, with no trailing slash', () => {
        // '/a/' would be a distinct path from the route it should match.
        expect(appHref('')).toBe('/a')
    })

    it('agrees with the exported pre-auth constant', () => {
        expect(CONNECT_HREF).toBe(`${APP_PREFIX}/connect`)
    })
})

describe('useOrgHref', () => {
    // Not stateful — calling outside a component is fine and keeps the test flat.
    const orgHref = useOrgHref()

    it('returns a prefixed string when there are no params', () => {
        expect(orgHref('gizmos')).toBe('/a/gizmos')
        expect(orgHref('')).toBe('/a')
    })

    it('returns a STRING, not an object, when there are no params', () => {
        // Load-bearing: an object href is a new identity every render, which
        // makes <Redirect> re-navigate forever (React #185).
        expect(typeof orgHref('gizmos')).toBe('string')
        expect(typeof orgHref('gizmos', {})).toBe('string')
    })

    it('returns an object with a prefixed pathname when params are present', () => {
        expect(orgHref('gizmos/[id]', { id: '123' })).toEqual({
            pathname: '/a/gizmos/[id]',
            params: { id: '123' },
        })
    })

    it('gives the same function each time, so an effect that names it does not run again', () => {
        expect(useOrgHref()).toBe(useOrgHref())
    })
})

describe('packageHref', () => {
    it('gives the mount of the package', () => {
        expect(packageHref('gizmos')).toBe('/gizmos')
        expect(packageHref('cogs')).toBe('/a/cogs')
    })

    it('refuses a package that is not installed or has no pages', () => {
        expect(() => packageHref('sprockets')).toThrow('"sprockets"')
        expect(() => packageHref('pageless')).toThrow('"pageless"')
    })
})

describe('packageReturnHref', () => {
    it('gives the page that the user left', () => {
        expect(packageReturnHref('gizmos', '/gizmos/g1?tab=log')).toBe('/gizmos/g1?tab=log')
    })

    it('gives the start of the package for no page, and for a saved page that is not its own', () => {
        expect(packageReturnHref('gizmos', undefined)).toBe('/gizmos')
        expect(packageReturnHref('gizmos', '/old/gizmos/g1')).toBe('/gizmos')
        expect(packageReturnHref('gizmos', '/a/cogs')).toBe('/gizmos')
    })
})

describe('activePackageFromPathname', () => {
    it('finds the package by its mount, also below it', () => {
        expect(activePackageFromPathname('/gizmos')).toBe('gizmos')
        expect(activePackageFromPathname('/gizmos/thread-1')).toBe('gizmos')
        expect(activePackageFromPathname('/a/cogs/folder/f1')).toBe('cogs')
    })

    it('takes the longest mount', () => {
        expect(activePackageFromPathname('/a/cogs/extra/x')).toBe('cogs-extra')
        expect(activePackageFromPathname('/a/cogs/extras')).toBe('cogs')
    })

    it('ignores a query string and a hash', () => {
        expect(activePackageFromPathname('/gizmos?folder=sent')).toBe('gizmos')
        expect(activePackageFromPathname('/gizmos#top')).toBe('gizmos')
    })

    it('gives null outside a package', () => {
        for (const path of ['/', '/a', '/a/', '/a/settings', '/gizmos-old', '/p/gizmos']) {
            expect(activePackageFromPathname(path)).toBeNull()
        }
    })
})

describe('isPublicPath', () => {
    it('is true for the public pages of packages and the pages around the sign-in', () => {
        for (const path of [
            '/p/gizmos/share/x',
            '/a/accept-invite',
            '/a/reset-password',
            '/a/setup',
            '/a/connect',
            '/a/verify-email',
            '/a/confirm-email',
        ]) {
            expect(isPublicPath(path)).toBe(true)
        }
    })

    it('is false for all others', () => {
        for (const path of ['/', '/a', '/a/settings', '/a/setup/next', '/a/connected', '/people']) {
            expect(isPublicPath(path)).toBe(false)
        }
    })
})

describe('isSetupStepPath', () => {
    it('is true for the steps only, and not for the page of the setup token', () => {
        expect(isSetupStepPath('/a/setup/next')).toBe(true)
        expect(isSetupStepPath('/a/setup/core~workspace')).toBe(true)
        for (const path of ['/a/setup', '/a/settings', '/a/setups/next', '/setup/next']) {
            expect(isSetupStepPath(path)).toBe(false)
        }
    })
})
