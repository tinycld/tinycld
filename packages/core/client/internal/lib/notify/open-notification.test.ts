import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import { expect, test } from 'vitest'

test.each([
    '/a/settings/about',
    '/a/widgets?order=1',
    '/p/widgets/share/token',
])('a page of the app opens: %s', path => {
    expect(hrefOfNotification(path)).toBe(path)
})

test.each([
    'https://x.example',
    '//x.example/a/settings',
    'javascript:alert(1)',
    '/api/files/1',
    '/a/../api/files/1',
    '/widgets',
    '',
    null,
    undefined,
    42,
])('nothing else opens: %s', path => {
    expect(hrefOfNotification(path)).toBeNull()
})
