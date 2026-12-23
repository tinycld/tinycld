import {
    imageAddress,
    isSvgAddress,
} from '@tinycld/core/client/internal/lib/markdown/image-address'
import { expect, it } from 'vitest'

it('gives the address that the owner of the text makes', () => {
    const sign = (uri: string) => `${uri}?token=t`
    expect(imageAddress('https://example.com/a.png', sign)).toBe(
        'https://example.com/a.png?token=t'
    )
    expect(imageAddress('https://example.com/a.png')).toBe('https://example.com/a.png')
})

it.each([
    ['https://example.com/a.svg', true],
    ['https://example.com/a.SVG?token=t.png#x', true],
    ['https://example.com/a.png?name=b.svg', false],
    ['https://example.com/svg', false],
])('%s is an SVG picture: %s', (uri, isSvg) => {
    expect(isSvgAddress(uri)).toBe(isSvg)
})
