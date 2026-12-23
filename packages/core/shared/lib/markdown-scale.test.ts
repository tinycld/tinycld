import { EDITOR_CONTENT_STYLES } from '@tinycld/core/client/internal/lib/editor/rich/editor-content-styles'
import { editorScaleFor } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import { describe, expect, it } from 'vitest'
import { markdownScale } from './markdown-scale'

// The `description` scale makes the READ view of a description equal to the
// editor that replaces it on a tap. Two files, one look: this drifts silently,
// so the CSS of the editor is parsed here and compared.
//
// If this fails after a restyle of the editor, put the new value into
// markdown-scale.ts. Do not relax the assertion: a difference moves the text
// below the finger of the reader on a tap.

/** The base of the page of the native editor. */
const EDITOR_BASE_PX = 14

/**
 * The `em` that a heading uses when a surface states no scale of its own. The
 * sizes are CSS variables, because a comment keeps its headings near the body
 * text. The fallback in each `var()` is the value of a description.
 */
function editorEm(selector: string): number {
    const rule = new RegExp(`\\.ProseMirror ${selector}[^{]*\\{([^}]*)\\}`)
    const body = EDITOR_CONTENT_STYLES.match(rule)?.[1]
    if (!body) throw new Error(`no rule for ${selector} in the editor stylesheet`)
    const size = body.match(/font-size:\s*var\([^,]+,\s*([\d.]+)em\)/)?.[1]
    if (!size) throw new Error(`no em fallback for ${selector}`)
    return Number.parseFloat(size)
}

describe('the description scale matches the editor', () => {
    const scale = markdownScale('description')

    it('uses the editor page’s base font size for body text', () => {
        expect(scale.bodySize).toBe(EDITOR_BASE_PX)
    })

    // With no size of its own the editor takes the body size of the app, and each
    // line grows on a tap.
    it('states a base font size rather than inheriting the page', () => {
        const declared = EDITOR_CONTENT_STYLES.match(
            /\.ProseMirror\s*\{[^}]*font-size:\s*var\(--editor-base-font-size,\s*(\d+)px\)/
        )
        expect(declared, 'the editor stylesheet states no base font size').not.toBeNull()
        expect(Number(declared?.[1])).toBe(EDITOR_BASE_PX)
    })

    // The renderer indents nothing by default, so the scale carries the indent.
    it('indents lists exactly as the editor does', () => {
        const indent = EDITOR_CONTENT_STYLES.match(
            /\.ProseMirror ul, \.ProseMirror ol\s*\{[^}]*padding-left:\s*([\d.]+)em/
        )
        expect(indent, 'the editor stylesheet states no list indent').not.toBeNull()
        // Not rounded: `em` in the editor is a real number
        expect(scale.listIndent).toBe(EDITOR_BASE_PX * Number.parseFloat(indent?.[1] ?? '0'))
    })

    it.each([
        ['h1', 'h1'],
        ['h2', 'h2'],
        ['h3', 'h3'],
    ] as const)('sizes %s exactly as the editor does', (key, selector) => {
        const expected = Math.round(EDITOR_BASE_PX * editorEm(selector))
        expect(scale[key].size).toBe(expected)
    })

    // One rule of the editor spaces every block, so a heading has the gap of a
    // paragraph.
    it('spaces blocks on the editor’s single rhythm', () => {
        const emMatch = EDITOR_CONTENT_STYLES.match(
            /\.ProseMirror > \* \+ \*\s*\{[^}]*margin-top:\s*var\([^,]+,\s*([\d.]+)em\)/
        )
        expect(emMatch).not.toBeNull()
        const expected = Math.round(EDITOR_BASE_PX * Number.parseFloat(emMatch?.[1] ?? '0'))
        expect(scale.paragraphSpacing).toBe(expected)
        expect(scale.h1.marginTop).toBe(expected)
        expect(scale.h2.marginTop).toBe(expected)
        expect(scale.h3.marginTop).toBe(expected)
    })

    // CSS margins collapse; React Native's do not. Setting both would double
    // every gap relative to the editor.
    it('sets a top margin only, because RN margins do not collapse', () => {
        expect(scale.h1.marginBottom).toBe(0)
        expect(scale.h2.marginBottom).toBe(0)
        expect(scale.h3.marginBottom).toBe(0)
    })

    it('draws no rule under a heading, because the editor draws none', () => {
        expect(scale.headingRule).toBe(false)
        expect(EDITOR_CONTENT_STYLES).not.toMatch(/\.ProseMirror h[12][^{]*\{[^}]*border-bottom/)
    })
})

// The editor and the read view take their numbers from one source, for each
// surface and not only for a description.
describe('the editor scale is the read scale, for every surface', () => {
    it.each(['description', 'compact'] as const)('matches the %s read scale', purpose => {
        const read = markdownScale(purpose)
        const editor = editorScaleFor(purpose)

        expect(editor.bodySize).toBe(read.bodySize)
        expect(editor.bodyLineHeight).toBe(read.bodyLineHeight)
        expect(editor.blockSpacing).toBe(read.paragraphSpacing)
        expect(editor.h1).toBe(read.h1.size)
        expect(editor.h2).toBe(read.h2.size)
        expect(editor.h3).toBe(read.h3.size)
        expect(editor.h4).toBe(read.h4.size)
    })

    // A comment is a message in a thread. A description is a document.
    it('keeps a comment visibly tighter than a description', () => {
        const comment = editorScaleFor('compact')
        const description = editorScaleFor('description')
        expect(comment.h1).toBeLessThan(description.h1)
        expect(comment.blockSpacing).toBeLessThan(description.blockSpacing)
    })
})

// React Native margins do not collapse, so a bottom margin is added to the top
// margin of the next block. A scale with an editor states each gap once.
describe('scales with an editor state their gaps once', () => {
    it.each(['description', 'compact'] as const)('%s sets no bottom margins', purpose => {
        const scale = markdownScale(purpose)
        expect(scale.h1.marginBottom).toBe(0)
        expect(scale.h2.marginBottom).toBe(0)
        expect(scale.h3.marginBottom).toBe(0)
        expect(scale.h4.marginBottom).toBe(0)
        expect(scale.h5.marginBottom).toBe(0)
        expect(scale.h6.marginBottom).toBe(0)
    })
})

describe('scales with an editor space every block alike', () => {
    it.each(['description', 'compact'] as const)('%s spaces headings as blocks', purpose => {
        const scale = markdownScale(purpose)
        for (const key of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const) {
            expect(scale[key].marginTop).toBe(scale.paragraphSpacing)
        }
    })
})

describe('the other purposes', () => {
    it('gives documentation its values', () => {
        const doc = markdownScale('documentation')
        expect(doc.bodySize).toBe(15)
        expect(doc.h1.size).toBe(24)
        expect(doc.h1.marginTop).toBe(16)
        expect(doc.headingRule).toBe(true)
    })

    it('defaults to documentation', () => {
        expect(markdownScale()).toEqual(markdownScale('documentation'))
    })

    // A `#` in a chat message is emphasis, not a document title.
    it('caps headings in a comment near body size', () => {
        const compact = markdownScale('compact')
        expect(compact.h1.size).toBeLessThanOrEqual(compact.bodySize + 2)
        expect(compact.headingRule).toBe(false)
    })

    it('spaces a comment more tightly than a help topic', () => {
        expect(markdownScale('compact').paragraphSpacing).toBeLessThan(
            markdownScale('documentation').paragraphSpacing
        )
    })
})
