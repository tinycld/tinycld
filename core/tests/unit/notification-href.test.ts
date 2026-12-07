import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { notificationHref } from '@tinycld/core/lib/notification-href'
import { normalizeLegacyAppPath } from '@tinycld/core/lib/org-routes'
import { describe, expect, it } from 'vitest'

// A notification row or push payload keeps the URL it was sent with. One sent
// before the app routes moved under /a (or by code that still writes a bare
// /settings path) must still open the screen, from the bell, a web push and
// a native push alike.
describe('notificationHref', () => {
    it('moves a legacy app path under the app prefix', () => {
        expect(notificationHref('/settings/backups')).toBe('/a/settings/backups')
        expect(notificationHref('/settings/forms/f1?x=1')).toBe('/a/settings/forms/f1?x=1')
    })

    it('keeps a current, public or absolute URL', () => {
        expect(notificationHref('/a/settings/backups')).toBe('/a/settings/backups')
        expect(notificationHref('/p/gizmos/share/tok')).toBe('/p/gizmos/share/tok')
        expect(notificationHref('https://example.test/x')).toBe('https://example.test/x')
    })

    it('answers null when there is nothing to open', () => {
        expect(notificationHref('')).toBeNull()
        expect(notificationHref(undefined)).toBeNull()
        expect(notificationHref(42)).toBeNull()
    })
})

// The service worker is plain JS served as-is, so it carries its own copy of
// the normalizer. It must answer exactly as the app's does.
describe('public/sw.js normalizeLegacyAppPath', () => {
    const source = readFileSync(join(import.meta.dirname, '../../../public/sw.js'), 'utf8')
    const context: Record<string, unknown> = { self: { addEventListener: () => {} }, clients: {} }
    runInNewContext(source, context)
    const swNormalize = context.normalizeLegacyAppPath as (path: string) => string

    it.each([
        '/settings/backups',
        '/accept-invite/tok',
        '/reset-password/tok',
        '/connect',
        '/setup?token=x',
        '/help/core:intro',
        '/a/settings',
        '/a',
        '/p/gizmos/share/tok',
        '/api/health',
        '/dav/gizmos/',
        'https://example.test/settings',
        '/',
    ])('%s', path => {
        expect(swNormalize(path)).toBe(normalizeLegacyAppPath(path))
    })
})
