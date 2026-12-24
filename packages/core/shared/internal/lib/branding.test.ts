import { normalizeBranding } from '@tinycld/core/shared/internal/lib/branding'
import { expect, test } from 'vitest'

const CROP = '{"x":0.5,"y":0,"zoom":2,"aspect":1.5}'

test('a name has no spaces around it, and an empty one is null', () => {
    expect(normalizeBranding({ name: '  Harbor Dental ' }).name).toBe('Harbor Dental')
    for (const name of ['', '   ', null]) expect(normalizeBranding({ name }).name).toBeNull()
})

test('a name is one line with no control characters', () => {
    expect(normalizeBranding({ name: 'Harbor\r\n\tDental   Care' }).name).toBe('Harbor Dental Care')
    expect(normalizeBranding({ name: 'Har\u0000bor \u0007 Dental\u007f\u0085' }).name).toBe(
        'Harbor Dental'
    )
    expect(normalizeBranding({ name: '\u0000\u001b' }).name).toBeNull()
    // The length counts after the correction. The emoji has a joiner, which must stay
    const longest = `${'a '.repeat(125)}👩‍⚕️b`
    expect([...longest]).toHaveLength(255)
    expect(normalizeBranding({ name: longest.replaceAll(' ', '\n\n\n') }).name).toBe(longest)
})

test('an update checks only the values that change', () => {
    const old = { name: 'x'.repeat(300), logo: 'a', logo_crop: '0,0,1', brand_color: 'teal' }
    const { logo: _logo, ...texts } = old
    expect(normalizeBranding(old, old)).toEqual(texts)
    expect(normalizeBranding({ ...old, name: ' Harbor ' }, old)).toEqual({
        ...texts,
        name: 'Harbor',
    })
    expect(normalizeBranding({ ...old, logo: null }, old).logo_crop).toBeNull()
    expect(() => normalizeBranding({ ...old, brand_color: 'red' }, old)).toThrow(
        expect.objectContaining({ code: 'color_invalid' })
    )
})

test.each(['é', '🦷'])('a name has at most 255 characters, not bytes: %s', character => {
    const longest = character.repeat(255)
    expect(normalizeBranding({ name: ` ${longest} ` }).name).toBe(longest)
    expect(() => normalizeBranding({ name: `${longest}a` })).toThrow(
        expect.objectContaining({
            code: 'name_too_long',
            field: 'name',
            message: expect.stringContaining('255'),
        })
    )
})

test('a color is in lower case, and an empty one is null', () => {
    expect(normalizeBranding({ brand_color: ' #1E40AF ' }).brand_color).toBe('#1e40af')
    for (const brand_color of ['', ' ', null]) {
        expect(normalizeBranding({ brand_color }).brand_color).toBeNull()
    }
    expect(() => normalizeBranding({ brand_color: '#12zz45' })).toThrow(
        expect.objectContaining({ code: 'color_invalid', field: 'brand_color' })
    )
})

test('a crop stays as it is, and goes with its logo', () => {
    expect(normalizeBranding({ logo: 'file', logo_crop: CROP }).logo_crop).toBe(CROP)
    expect(normalizeBranding({ logo: 'file', logo_crop: '' }).logo_crop).toBeNull()
    expect(normalizeBranding({ logo: null, logo_crop: '0,0,1' }).logo_crop).toBeNull()
})

test('a crop that the avatar cannot read is refused', () => {
    const noAspect = '{"x":0,"y":0,"zoom":1}'
    const textInNumber = '{"x":"0","y":0,"zoom":1,"aspect":1}'
    for (const logo_crop of ['0,0,1', 'null', noAspect, textInNumber]) {
        expect(() => normalizeBranding({ logo: 'file', logo_crop }), logo_crop).toThrow(
            expect.objectContaining({ code: 'crop_invalid', field: 'logo_crop' })
        )
    }
    // Correct JSON, but longer than any crop that the app writes
    expect(() => normalizeBranding({ logo: 'file', logo_crop: CROP.padEnd(201) })).toThrow(
        expect.objectContaining({
            code: 'crop_too_long',
            field: 'logo_crop',
            message: 'The position of the logo is not correct. Set it again.',
        })
    )
})
