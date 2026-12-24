import { lettersOf, randomText } from '@tinycld/core/server/internal/sharing/random-text'
import { expect, test } from 'vitest'

test('each byte below 248 gives the character of its place, and 248 to 255 give none', () => {
    expect(lettersOf([0, 25, 26, 51, 52, 61])).toBe('azAZ09')
    expect(lettersOf([62, 123, 186, 247])).toBe('a9a9')
    // With these eight, `a` to `h` would come more often than the others
    expect(lettersOf([248, 249, 250, 251, 252, 253, 254, 255])).toBe('')
    expect(lettersOf([255, 1, 248, 2])).toBe('bc')
})

test('a text has its length, also when some bytes give no character', () => {
    for (const length of [0, 1, 22, 64]) expect(randomText(length)).toHaveLength(length)
})
