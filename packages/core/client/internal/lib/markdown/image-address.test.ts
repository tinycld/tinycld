import {
    imageAddress,
    isSvgAddress,
} from '@tinycld/core/client/internal/lib/markdown/image-address'
import { describe, expect, it, vi } from 'vitest'

const SERVER = 'https://cloud.example.com'

describe('imageAddress', () => {
    it.each([
        ['https://cloud.example.com/a.png?x=1', 'https://cloud.example.com/a.png?x=1'],
        ['HTTPS://Cloud.Example.com:443/a.png', 'HTTPS://Cloud.Example.com:443/a.png'],
        ['/api/files/a.png', 'https://cloud.example.com/api/files/a.png'],
        ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'],
        ['blob:https://cloud.example.com/1', 'blob:https://cloud.example.com/1'],
    ])('loads %j', (uri, address) => {
        expect(imageAddress(uri, SERVER)).toBe(address)
    })

    it.each([
        'https://example.org/a.png',
        'http://cloud.example.com/a.png',
        'https://cloud.example.com:8443/a.png',
        'https://cloud.example.com.example.org/a.png',
        'https://cloud.example.com@example.org/a.png',
        'https://example.org\\@cloud.example.com/a.png',
        'https:example.org/a.png',
        'https:\\\\example.org/a.png',
        '//example.org/a.png',
        '/\\example.org/a.png',
        '\\\\example.org/a.png',
        '/\t/example.org/a.png',
        // `![x](< https://…>)` keeps the space, and a browser does not
        '  https://example.org/a.png',
        ' //example.org/a.png',
        ' /\\example.org/a.png',
        '\n//example.org/a.png',
    ])('does not load %j, and does not sign it', uri => {
        const sign = vi.fn((address: string) => `${address}?token=t`)
        expect(imageAddress(uri, SERVER)).toBeNull()
        expect(imageAddress(uri, SERVER, sign)).toBeNull()
        expect(sign).not.toHaveBeenCalled()
    })

    it.each([
        'file:///etc/a.png',
        'ftp://example.org/a.png',
        'javascript:alert(1)',
        'data:text/html,x',
        'images/a.png',
        '',
    ])('does not load %j, which names no picture', uri => {
        expect(imageAddress(uri, SERVER)).toBeNull()
        expect(imageAddress(uri, SERVER, address => address)).toBeNull()
    })

    // The forms of a file of the app: in a web build, on iOS, on Android, and with the development server
    it.each([
        ['/assets/a-1.png', `${SERVER}/assets/a-1.png`],
        ['file:///app/a.png', 'file:///app/a.png'],
        ['images_a', 'images_a'],
        ['http://localhost:8081/assets/a.png', 'http://localhost:8081/assets/a.png'],
    ])('loads %j, which the owner of the text gives', (given, address) => {
        expect(imageAddress('images/a.png', SERVER, () => given)).toBe(address)
    })

    it('takes the spaces around an address away, also for the owner of the text', () => {
        const sign = vi.fn((address: string) => `${address}?token=t`)
        expect(imageAddress(' /files/a.png ', SERVER, sign)).toBe(`${SERVER}/files/a.png?token=t`)
        expect(sign).toHaveBeenCalledExactlyOnceWith('/files/a.png')
        expect(imageAddress(` ${SERVER}/a.png`, SERVER)).toBe(`${SERVER}/a.png`)
        expect(imageAddress(' images/a.png', SERVER, address => address)).toBeNull()
    })

    it('loads nothing of a server while the server is not known', () => {
        expect(imageAddress(`${SERVER}/a.png`, null)).toBeNull()
        expect(imageAddress('/a.png', null)).toBeNull()
    })
})

it.each([
    ['https://example.com/a.svg', true],
    ['https://example.com/a.SVG?token=t.png#x', true],
    ['https://example.com/a.png?name=b.svg', false],
    ['https://example.com/svg', false],
])('%s is an SVG picture: %s', (uri, isSvg) => {
    expect(isSvgAddress(uri)).toBe(isSvg)
})
