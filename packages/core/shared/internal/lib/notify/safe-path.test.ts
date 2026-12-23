import { safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'
import { expect, test } from 'vitest'

test.each([
    '/a',
    '/a/',
    '/a?tab=1',
    '/a/notestub/1?thread=2',
    '/a/notestub/1#end',
    '/a/notestub/..name/1.2',
    '/a/notestub/%C3%A9%20b',
    '/a/notestub?next=//x/../y%2Fz',
    '/p/notestub/share/abc',
])('%s is a page of the app', path => {
    expect(safePath(path)).toBe(path)
})

test.each([
    null,
    '',
    'a/notestub',
    ' /a',
    '/a ',
    '/a/.. ',
    '/a/x\u00a0',
    '/a/%252e%252e/api',
    '/a/%252E./api',
    '/a/x%252ey',
    '/a/x%252fy',
    '/a/x%255cy',
    '/a/x%25252fy',
    '//x.example/a',
    'https://x.example',
    'https://x.example/a/notestub',
    'javascript:alert(1)',
    '/',
    '/abc',
    '/api/files/1',
    '/p',
    '/p/',
    '/p?x=1',
    '/a/../api',
    '/a/..',
    '/a/./x',
    '/a/..?x=1',
    '/a/..#x',
    '/a/%2e%2e/api',
    '/a/%2E%2E/api',
    '/a/.%2e/api',
    '/a/%2e/x',
    '/a/x%2fy',
    '/a/x%2Fy',
    '/a/x%5cy',
    '/a//x.example',
    '/a\\x',
    '/a/x?y=\\z',
    '/a/x\ny',
    '/a/x\u0000',
    '/a/x?y=\u0085',
])('%j is dropped', path => {
    expect(safePath(path)).toBeNull()
})
