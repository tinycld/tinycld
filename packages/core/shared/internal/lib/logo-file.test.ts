import { logoTypeOf } from '@tinycld/core/shared/internal/lib/logo-file'
import { expect, test } from 'vitest'

const bytesOf = (text: string) => Uint8Array.from(text, character => character.charCodeAt(0))

test.each([
    ['image/png', '\x89PNG\r\n\x1a\n…'],
    ['image/jpeg', '\xff\xd8\xff\xe0'],
    ['image/webp', 'RIFF\x01\x02\x03\x04WEBPVP8 '],
])('the first bytes of a file say that it is %s', (type, start) => {
    expect(logoTypeOf(bytesOf(start))).toBe(type)
    // A file that ends in its signature
    expect(logoTypeOf(bytesOf(start.slice(0, 2)))).toBeNull()
})

test.each([
    ['nothing', ''],
    ['text', 'no picture'],
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['GIF', 'GIF89a'],
    ['a sound in the same container as WebP', 'RIFF\x01\x02\x03\x04WAVEfmt '],
])('%s is no logo', (_case, start) => {
    expect(logoTypeOf(bytesOf(start))).toBeNull()
})
