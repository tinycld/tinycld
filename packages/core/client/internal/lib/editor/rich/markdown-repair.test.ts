import { describe, expect, it } from 'vitest'
import { findDamagedTableRows, repairMarkdown } from './markdown-repair'

// The output of the editor is compared against a stored baseline to decide
// whether a document changed, so a repair must never change a correct text.

describe('code spans', () => {
    // The text does not say where a broken span ends. getEditorMarkdown writes
    // the fences from the document.
    it.each([
        'A span: `a ` b`.',
        'Both `a` and `b` work.',
        '`C:\\` and `x`',
        '\\\\`a` and `b`',
        'x `a`` y\n\nNext `p ` q` end',
        '```go\nfmt.Println("`")\n```\n',
    ])('does not guess a fence: %j', source => {
        expect(repairMarkdown(source)).toBe(source)
    })
})

describe('table cell pipes', () => {
    // Damage here is detectable but not repairable: `| x | y | z |` in a
    // two-column table could be `x | y` + `z` or `x` + `y | z`, and picking
    // wrong corrupts the table in a way that looks intentional.
    it('reports a row with too many cells', () => {
        const broken = ['| a | b |', '| --- | --- |', '| x | y | z |'].join('\n')
        expect(findDamagedTableRows(broken)).toEqual(['| x | y | z |'])
    })

    it('reports nothing for a well-formed table', () => {
        const table = [
            '| Board size | First paint |',
            '| ---------- | ----------- |',
            '| 50 cards   | fine        |',
        ].join('\n')
        expect(findDamagedTableRows(table)).toEqual([])
        expect(repairMarkdown(table)).toBe(table)
    })

    it('treats an escaped pipe as part of its cell', () => {
        const table = ['| a | b |', '| --- | --- |', '| x \\| y | z |'].join('\n')
        expect(findDamagedTableRows(table)).toEqual([])
        expect(repairMarkdown(table)).toBe(table)
    })

    it('ignores prose that merely contains a pipe', () => {
        const prose = 'Run a | b in the shell.'
        expect(findDamagedTableRows(prose)).toEqual([])
        expect(repairMarkdown(prose)).toBe(prose)
    })
})

describe('whole documents', () => {
    it('leaves a long description unchanged', () => {
        // It has many constructs of markdown at once.
        const seed = [
            '## What we know',
            '',
            'Lists with **200+ rows** take several seconds to first paint.',
            '',
            '| Board size | First paint |',
            '| ---------- | ----------- |',
            '| 50 cards   | fine        |',
            '',
            '> Measure first.',
            '',
            'See [the notes](https://example.com/notes).',
            '',
        ].join('\n')
        expect(repairMarkdown(seed)).toBe(seed)
    })

    it('preserves modifier glyphs verbatim', () => {
        const typed = 'Press ⌘K then ⇧⌥P.'
        expect(repairMarkdown(typed)).toBe(typed)
    })
})
