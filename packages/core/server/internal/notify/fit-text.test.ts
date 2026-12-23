import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { FIT_TEXT_CASES } from '@tinycld/core/server/internal/notify/fit-text-cases'
import { expect, test } from 'vitest'

test.each(FIT_TEXT_CASES)('%s', (_name, text, limits, expected) => {
    expect(fitText(text, limits)).toBe(expected)
})

test('no result is over a limit, and no cut is inside a character', () => {
    const segments = new Intl.Segmenter('en', { granularity: 'grapheme' })
    for (const [name, text] of FIT_TEXT_CASES) {
        const clean = fitText(text, { characters: 1000, bytes: 4000 })
        const ends = new Set([0])
        for (const { index, segment } of segments.segment(clean)) ends.add(index + segment.length)
        for (let limit = 0; limit < 40; limit++) {
            for (const limits of [
                { characters: limit, bytes: 4000 },
                { characters: 1000, bytes: limit },
            ]) {
                const fitted = fitText(text, limits)
                expect([...fitted].length, name).toBeLessThanOrEqual(limits.characters)
                expect(Buffer.byteLength(fitted), name).toBeLessThanOrEqual(limits.bytes)
                if (fitted === clean || fitted === '') continue
                expect(clean.startsWith(fitted.slice(0, -1)), name).toBe(true)
                expect(ends, `${name} at ${limit}`).toContain(fitted.length - 1)
            }
        }
    }
})
