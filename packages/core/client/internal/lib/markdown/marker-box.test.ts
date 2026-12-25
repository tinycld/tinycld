import {
    blockTopSpace,
    firstTopMargin,
    markerBoxWidth,
} from '@tinycld/core/client/internal/lib/markdown/marker-box'
import { markdownScale } from '@tinycld/core/shared/lib/markdown-scale'
import { createElement } from 'react'
import { describe, expect, it, test } from 'vitest'

// The read view draws the marker in a box before the text, and the editor draws it inside the indent of the list.
// `TokenRenderer.list` takes the box off the indent, so that the text is at the same place in both. This works only when
// the width is the one that @jsamr/react-native-li uses.
describe('the marker box matches what the list library lays out', () => {
    const BASE = 14
    // `defaultComputeMarkerBoxWidth` of @jsamr/react-native-li
    const perCodepoint = (codepoints: number) => codepoints * BASE * 0.6

    it('reserves two codepoints for a bullet list — "• "', () => {
        expect(markerBoxWidth(false, BASE, 1, 3)).toBe(perCodepoint(2))
    })

    it('reserves three for single-digit numbers — "1. "', () => {
        expect(markerBoxWidth(true, BASE, 1, 3)).toBe(perCodepoint(3))
    })

    it('reserves four once the list reaches ten items — "10. "', () => {
        expect(markerBoxWidth(true, BASE, 1, 10)).toBe(perCodepoint(4))
    })

    // A list that starts at 8 has a number with two digits at its third item
    it('measures the index RANGE, not the item count', () => {
        expect(markerBoxWidth(true, BASE, 8, 3)).toBe(perCodepoint(4))
    })

    it('measures at least one item, so an empty list is not a backwards range', () => {
        expect(markerBoxWidth(true, BASE, 1, 0)).toBe(perCodepoint(3))
    })

    it('scales with the surface, since a comment renders larger than a description', () => {
        expect(markerBoxWidth(false, 15, 1, 3)).toBe(2 * 15 * 0.6)
    })
})

describe('firstTopMargin', () => {
    const block = (style?: object) => createElement('p', { key: 'p', style } as object)

    it('is the one of a paragraph or a heading that comes first', () => {
        expect(firstTopMargin([block({ marginTop: 6 }), block({ marginTop: 9 })])).toBe(6)
        expect(firstTopMargin([block({ marginTop: 20, marginBottom: 4 }), 'text'])).toBe(20)
    })

    it('finds the first child that shows', () => {
        expect(firstTopMargin([null, block({ marginTop: 6 })])).toBe(6)
    })

    it('is zero for a text, for a child with no margin and for no child', () => {
        expect(firstTopMargin(['text', block({ marginTop: 6 })])).toBe(0)
        expect(firstTopMargin([block(), block({ marginTop: 6 })])).toBe(0)
        expect(firstTopMargin([block({ marginTop: '10%' })])).toBe(0)
        expect(firstTopMargin([])).toBe(0)
    })
})

test.each([
    ['a paragraph and a heading', { style: { marginTop: 8 } }, 8],
    ['a quote and a line', { style: { marginVertical: 12 } }, 12],
    ['a code block', { contentContainerStyle: { marginTop: 8, padding: 12 } }, 8],
    ['a table', { tableStyle: { marginTop: 8 } }, 8],
    ['a list', { style: { marginLeft: 4 } }, 0],
])('the space above %s', (_name, props, space) => {
    expect(blockTopSpace(createElement('p', props as object))).toBe(space)
})

// Chromium starts the text of `ol { padding-left: 1.5em }` at 21px for a bullet, for 3 items and for 10 items: a marker
// that is wider than the indent goes out to the left, and the text stays. So the margin of the read view can be below zero.
it('needs a margin below zero for a marker that is wider than the indent', () => {
    const { bodySize, listIndent } = markdownScale('description')
    expect(listIndent).toBe(21)
    expect(listIndent - markerBoxWidth(false, bodySize, 1, 3)).toBeGreaterThan(0)
    expect(listIndent - markerBoxWidth(true, bodySize, 1, 10)).toBeLessThan(0)
})
