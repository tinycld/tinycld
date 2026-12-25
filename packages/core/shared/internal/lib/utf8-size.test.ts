import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'
import { expect, test } from 'vitest'

test.each([
    '',
    'abc',
    'é€😀a',
    'a\u007f\u0080\u07ff\u0800\ud7ff\ue000\uffff',
    `${'x'.repeat(9)}日本`,
])('gives the bytes of `%s` as UTF-8', text => {
    expect(utf8Size(text)).toBe(new TextEncoder().encode(text).length)
})
