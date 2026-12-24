import fixture from '@tinycld/core/shared/internal/lib/emoji-fixtures/normalize-cases.json'
import { describe, expect, it } from 'vitest'
import { CANONICAL_EMOJI, TONABLE_EMOJI } from './canonical-forms'
import { isCanonicalEmoji, normalizeEmoji } from './normalize'
import { applyTone, SKIN_TONES } from './tones'

interface Case {
    raw: string
    want: string | null
    why: string
}

const cases: Case[] = fixture.cases

const toUnified = (glyph: string) =>
    Array.from(glyph, part => part.codePointAt(0)?.toString(16)).join('-')

const fromUnified = (unified: string) =>
    unified
        .split('-')
        .map(hex => String.fromCodePoint(Number.parseInt(hex, 16)))
        .join('')

describe('normalizeEmoji, the cases of the old server', () => {
    it.each(cases)('$why', ({ raw, want }) => {
        expect(normalizeEmoji(raw)).toBe(want)
    })
})

describe('the canonical form', () => {
    it('has the variation selector, which NFC does not add', () => {
        expect('❤'.normalize('NFC')).not.toBe('❤️')
        expect(normalizeEmoji('❤')).toBe('❤️')
        expect(normalizeEmoji('❤️')).toBe('❤️')
    })

    it('ignores the space around an emoji', () => {
        expect(normalizeEmoji(' 👍 ')).toBe('👍')
    })

    it('is stable for each emoji of the table', () => {
        const changed = [...CANONICAL_EMOJI].filter(emoji => normalizeEmoji(emoji) !== emoji)
        expect(changed).toEqual([])
    })

    it('accepts each tone of each emoji that takes one', () => {
        // The tone of a sequence such as 🧝‍♀️ is on the person, so it is not at the end
        const toned = [...TONABLE_EMOJI].flatMap(base =>
            SKIN_TONES.map(tone => fromUnified(applyTone(toUnified(base), tone)))
        )
        expect(toned.filter(emoji => normalizeEmoji(emoji) !== emoji)).toEqual([])
    })

    it('has the full table', () => {
        expect(CANONICAL_EMOJI.size).toBeGreaterThanOrEqual(1000)
        expect(TONABLE_EMOJI.size).toBeGreaterThanOrEqual(300)
    })
})

describe('what is not an emoji', () => {
    it.each(['not an emoji', 'hello', 'a', 'constructor'])('rejects the text %s', text => {
        expect(normalizeEmoji(text)).toBeNull()
    })

    it('rejects a digit and a sign, which have the Unicode property Emoji', () => {
        expect(normalizeEmoji('5')).toBeNull()
        expect(normalizeEmoji('#')).toBeNull()
    })

    it('accepts a keycap', () => {
        expect(normalizeEmoji('5️⃣')).toBe('5️⃣')
        expect(normalizeEmoji('#️⃣')).toBe('#️⃣')
    })

    it('keeps a tone only on an emoji that takes one', () => {
        expect(normalizeEmoji('👍🏽')).toBe('👍🏽')
        expect(normalizeEmoji('✌🏻')).toBe('✌🏻')
        expect(normalizeEmoji('🎉🏽')).toBeNull()
    })

    it('rejects the flag of a country, which the picker does not have', () => {
        for (const flag of ['🇺🇦', '🇺🇸', '🇯🇵']) expect(normalizeEmoji(flag)).toBeNull()
    })

    it('keeps the other flags', () => {
        for (const flag of ['🏳️‍🌈', '🏴‍☠️', '🏁', '🏴󠁧󠁢󠁳󠁣󠁴󠁿']) expect(normalizeEmoji(flag)).toBe(flag)
    })

    it('rejects no text, only space, and many emoji', () => {
        for (const text of ['', '   ', '👍👍', '👍'.repeat(20)]) {
            expect(normalizeEmoji(text)).toBeNull()
        }
    })
})

describe('isCanonicalEmoji', () => {
    it.each(['👍', '❤️', '👍🏽'])('%s is canonical', emoji => {
        expect(isCanonicalEmoji(emoji)).toBe(true)
    })

    it.each(['❤', 'not an emoji', ' 👍 '])('"%s" is not', text => {
        expect(isCanonicalEmoji(text)).toBe(false)
    })
})
