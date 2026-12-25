import { escapeMarkdown } from '@tinycld/core/shared/lib/markdown-escape'
import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'

/**
 * A display name is user-controlled and gets spliced into markdown source when
 * a mention renders. Without escaping, the name IS markup in someone else's
 * comment.
 */
describe('escapeMarkdown', () => {
    it('neutralizes a link construct', () => {
        const name = '[click](javascript:alert(1))'
        const escaped = escapeMarkdown(name)

        expect(escaped).not.toContain('](')
        // The text still reads as what the user typed, just inert.
        expect(escaped.replace(/\\/g, '')).toBe(name)
    })

    it('neutralizes an image construct', () => {
        // Worse than a link: an image needs no tap. The reader's client fetches
        // it on render, so an unescaped name is a tracking pixel in every
        // comment that mentions its owner.
        const escaped = escapeMarkdown('![x](https://evil.test/track.png)')

        expect(escaped).not.toContain('![')
        expect(escaped).not.toContain('](')
    })

    it('escapes a backslash so an escape cannot be un-escaped', () => {
        // `\` first in the character class, or `\[` would become `\\[` — a
        // literal backslash followed by a live bracket.
        expect(escapeMarkdown('a\\[b](c)')).toBe('a\\\\\\[b\\]\\(c\\)')
    })

    it('leaves ordinary names untouched', () => {
        expect(escapeMarkdown('Ada Lovelace')).toBe('Ada Lovelace')
        expect(escapeMarkdown('李雷')).toBe('李雷')
        expect(escapeMarkdown("O'Brien")).toBe("O'Brien")
    })

    it('escapes emphasis and code punctuation', () => {
        expect(escapeMarkdown('*bold*')).toBe('\\*bold\\*')
        expect(escapeMarkdown('_em_')).toBe('\\_em\\_')
        expect(escapeMarkdown('`code`')).toBe('\\`code\\`')
    })

    it('escapes constructs that only bite at the start of a line', () => {
        // A name is spliced mid-sentence today, but "@- item" or "@# Heading"
        // becomes block markup the moment a mention opens a line.
        expect(escapeMarkdown('- item')).toBe('\\- item')
        expect(escapeMarkdown('# Heading')).toBe('\\# Heading')
        expect(escapeMarkdown('> quote')).toBe('\\> quote')
    })

    it('escapes a pipe so a name cannot break a table row', () => {
        expect(escapeMarkdown('a|b')).toBe('a\\|b')
    })

    it('is a no-op on the empty string', () => {
        expect(escapeMarkdown('')).toBe('')
    })

    it('escapes each character of a long text, also at the end of a slice', () => {
        expect(escapeMarkdown('*'.repeat(10_000))).toBe('\\*'.repeat(10_000))
        const pairs = `x${'😀'.repeat(5000)}`
        expect(escapeMarkdown(pairs)).toBe(pairs)
    })

    it('keeps line breaks', () => {
        expect(escapeMarkdown('line one\nline two')).toBe('line one\nline two')
    })

    it('escapes a colon so an address does not become a link', () => {
        expect(escapeMarkdown('![x](https://tracker.example/p.png)')).toBe(
            '\\!\\[x\\]\\(https\\://tracker\\.example/p\\.png\\)'
        )
        expect(escapeMarkdown('<img src=x>')).toBe('\\<img src=x\\>')
    })

    // The renderer makes links from bare addresses and reads HTML: both are on here
    it.each([
        '![x](https://tracker.example/p.png)',
        '[click](javascript:alert(1))',
        'see https://tracker.example/p.png now',
        'see www.tracker.example now',
        'write to a@tracker.example',
        '<https://tracker.example>',
        'mailto:a@tracker.example',
    ])('gives %j back as plain text', text => {
        const renderer = new MarkdownIt({ html: true, linkify: true })
        const [open, inline, close, ...rest] = renderer.parse(escapeMarkdown(text), {})
        expect([open?.type, close?.type, rest]).toEqual(['paragraph_open', 'paragraph_close', []])
        const parts = inline?.children ?? []
        expect(parts.map(part => part.type).filter(type => type !== 'text')).toEqual([])
        expect(parts.map(part => part.content).join('')).toBe(text)
    })
})
