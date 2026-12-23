import {
    brandColorSchema,
    orgNameSchema,
    swatchColor,
} from '@tinycld/core/shared/internal/lib/branding-schemas'
import { DEFAULT_BRAND_COLOR } from '@tinycld/core/shared/lib/branding'
import { expect, test } from 'vitest'

const messagesOf = ({
    error,
}: {
    error?: { issues: { path: PropertyKey[]; message: string }[] }
}) => error?.issues.map(({ path, message }) => [path.join('.'), message])

test('a name is the text that the server stores', () => {
    expect(orgNameSchema.parse({ name: '  Harbor \n Dental ' })).toEqual({ name: 'Harbor Dental' })
    const longest = '🦷'.repeat(255)
    expect(orgNameSchema.parse({ name: ` ${longest} ` })).toEqual({ name: longest })
})

test.each([
    ['', 'Enter a name'],
    [' \u0000 ', 'Enter a name'],
    ['🦷'.repeat(256), 'The name can have at most 255 characters.'],
])('refuses the name %j', (name, message) => {
    expect(messagesOf(orgNameSchema.safeParse({ name }))).toEqual([['name', message]])
})

test.each([
    ['', ''],
    ['   ', ''],
    ['#0d9488', '#0d9488'],
    ['  #ABCDEF ', '#abcdef'],
])('the color %j is %j', (typed, stored) => {
    expect(brandColorSchema.parse({ brand_color: typed })).toEqual({ brand_color: stored })
})

test.each([
    'red',
    '#12345',
    '#1234567',
    '0d9488',
    '#12345g',
])('refuses the color %j', brand_color => {
    expect(messagesOf(brandColorSchema.safeParse({ brand_color }))).toEqual([
        ['brand_color', 'Enter # and six hex digits, like #0d9488.'],
    ])
})

test('the swatch has the typed color, and the default until it is correct', () => {
    expect(swatchColor(' #1e40af ')).toBe('#1e40af')
    expect(swatchColor('#12')).toBe(DEFAULT_BRAND_COLOR)
    expect(swatchColor('')).toBe(DEFAULT_BRAND_COLOR)
})
