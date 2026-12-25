import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import { expect, test, vi } from 'vitest'

vi.mock('ferrobase:packages', () => ({
    packages: [
        { name: 'gizmos', mount: '/gizmos' },
        { name: 'cogs', mount: '/a/cogs' },
        { name: 'pageless', mount: null },
    ],
}))

test.each([
    '/a/settings/about',
    '/a/settings/gizmos/rules',
    '/a/cogs/c1',
    '/a/pageless',
    '/a/widgets?order=1',
    '/p/widgets/share/token',
])('a page of the app opens: %s', path => {
    expect(hrefOfNotification(path)).toBe(path)
})

test.each([
    ['/a/gizmos', '/gizmos'],
    ['/a/gizmos/g1', '/gizmos/g1'],
    ['/a/gizmos?thread=t1', '/gizmos?thread=t1'],
    ['/a/gizmos-extra', '/a/gizmos-extra'],
])('a page of a package opens where the build has it: %s', (path, href) => {
    expect(hrefOfNotification(path)).toBe(href)
})

test.each([
    'https://x.example',
    '//x.example/a/settings',
    'javascript:alert(1)',
    '/api/files/1',
    '/a/../api/files/1',
    '/a/gizmos/../../api/files/1',
    '/widgets',
    '',
    null,
    undefined,
    42,
])('nothing else opens: %s', path => {
    expect(hrefOfNotification(path)).toBeNull()
})
