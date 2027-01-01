import {
    APP_PREFIX,
    activePackageFromPathname,
    appHref,
    CONNECT_HREF,
    isPublicPath,
    isSetupStepPath,
    packageHref,
    packageOfAppRoute,
    packagePublicHref,
    packageReturnHref,
    pathOfRoute,
    useOrgHref,
} from '@tinycld/core/client/lib/org-routes'
import { describe, expect, it, vi } from 'vitest'

// A mount outside the prefix of the app too: the helpers read what the build gives, and assume no form
vi.mock('ferrobase:packages', () => ({
    packages: [
        { name: 'gizmos', mount: '/gizmos', publicMount: '/p/gizmos' },
        { name: 'cogs', mount: '/a/cogs', publicMount: null },
        { name: 'cogs-extra', mount: '/a/cogs/extra', publicMount: null },
        { name: 'pageless', mount: null, publicMount: null },
    ],
}))

describe('packagePublicHref', () => {
    it('gives the public mount, and refuses a package with no public page', () => {
        expect(packagePublicHref('gizmos')).toBe('/p/gizmos')
        expect(() => packagePublicHref('cogs')).toThrow('"cogs"')
        expect(() => packagePublicHref('sprockets')).toThrow('"sprockets"')
    })
})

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

describe('pathOfRoute', () => {
    it.each([
        ['a/(app)', '/a'],
        ['a/connect', '/a/connect'],
        ['a/setup/index', '/a/setup'],
        ['a/setup/[step]', '/a/setup/[step]'],
        ['p/gizmos/share/[token]', '/p/gizmos/share/[token]'],
        ['index', '/'],
        ['+not-found', '/+not-found'],
    ])('gives the path of the route %s', (name, path) => {
        expect(pathOfRoute(name)).toBe(path)
    })

    it('tells the public routes from the private ones', () => {
        expect(isPublicPath(pathOfRoute('p/gizmos/open'))).toBe(true)
        expect(isPublicPath(pathOfRoute('a/setup/index'))).toBe(true)
        expect(isPublicPath(pathOfRoute('a/setup/[step]'))).toBe(false)
        expect(isPublicPath(pathOfRoute('a/(app)'))).toBe(false)
    })
})

describe('packageOfAppRoute', () => {
    it('finds the package of a route below a/(app), and none for a page of the app', () => {
        expect(packageOfAppRoute('cogs/[id]')).toBe('cogs')
        expect(packageOfAppRoute('cogs')).toBe('cogs')
        expect(packageOfAppRoute('settings')).toBeNull()
        expect(packageOfAppRoute('index')).toBeNull()
    })
})

// `one` gives a layout such a name when a page below it has the name of its folder
describe('a layout that `one` renamed', () => {
    it('is still of its package', () => {
        expect(packageOfAppRoute('__one_layout:./a/(app)/cogs/_layout.tsx')).toBe('cogs')
        expect(packageOfAppRoute('__one_layout:./a/(app)/settings/_layout.tsx')).toBeNull()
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
