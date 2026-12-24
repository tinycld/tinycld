import { thumbnailAddress } from '@tinycld/core/shared/lib/thumbnail-address'
import { expect, test } from 'vitest'

test('the size goes before the signature', () => {
    expect(thumbnailAddress('https://x/api/files/1?exp=2&sig=3', '200x200')).toBe(
        'https://x/api/files/1/thumb/200x200?exp=2&sig=3'
    )
})

test('a public file has no signature', () => {
    expect(thumbnailAddress('https://x/api/files/1', '800x0')).toBe(
        'https://x/api/files/1/thumb/800x0'
    )
})
