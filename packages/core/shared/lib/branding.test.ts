import { DEFAULT_BRAND_COLOR, isValidColor } from '@tinycld/core/shared/lib/branding'
import { expect, test } from 'vitest'

test('a brand color is # and six hex digits', () => {
    const valid = [DEFAULT_BRAND_COLOR, '#1e40af', '#1E40AF']
    const others = ['', '1e40af', '#1e4', '#12zz45', '#1e40af80', ' #1e40af', '#1e40af\n', 'red;}']
    expect([...valid, ...others].filter(isValidColor)).toEqual(valid)
})
