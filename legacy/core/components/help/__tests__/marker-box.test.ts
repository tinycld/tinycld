import { markdownScale } from '@tinycld/core/shared/lib/markdown-scale'
import { describe, expect, it } from 'vitest'
import { markerBoxWidth } from '../marker-box'

// The read view lays the marker out as a sibling box BEFORE the text, while the
// editor draws it inside `ul { padding-left }`. HelpRenderer.list subtracts the
// marker box from the indent so the TEXT lands on the same x in both — which
// only works if the width matches what @jsamr/react-native-li actually lays
// out. It used to be a constant `fontSize * 1.2` (a two-codepoint disc), so
// every ordered list rendered 8.4px right of the editor. Nothing caught it:
// editor-read-parity.spec.ts only exercised a bullet list.
describe('the marker box matches what the list library lays out', () => {
    const BASE = 14
    // @jsamr/react-native-li's defaultComputeMarkerBoxWidth.
    const perCodepoint = (codepoints: number) => codepoints * BASE * 0.6

    it('reserves two codepoints for a bullet list — "• "', () => {
        expect(markerBoxWidth(false, BASE, 1, 3)).toBe(perCodepoint(2))
    })

    it('reserves three for single-digit numbers — "1. "', () => {
        expect(markerBoxWidth(true, BASE, 1, 3)).toBe(perCodepoint(3))
    })

    // The case the old constant was furthest off on: it reserved 16.8px where
    // the library lays out 33.6px.
    it('reserves four once the list reaches ten items — "10. "', () => {
        expect(markerBoxWidth(true, BASE, 1, 10)).toBe(perCodepoint(4))
    })

    // A list starting at 8 reaches double digits by its third item, so the
    // range — not the length — is what decides the width.
    it('measures the index RANGE, not the item count', () => {
        expect(markerBoxWidth(true, BASE, 8, 3)).toBe(perCodepoint(4))
    })

    // A list with no items still renders a marker box for the item being typed;
    // measuring an empty range would ask the counter for a backwards span.
    it('measures at least one item, so an empty list is not a backwards range', () => {
        expect(markerBoxWidth(true, BASE, 1, 0)).toBe(perCodepoint(3))
    })

    it('scales with the surface, since a comment renders larger than a description', () => {
        expect(markerBoxWidth(false, 15, 1, 3)).toBe(2 * 15 * 0.6)
    })
})

// The whole point of the subtraction: rendered text starts at the editor's
// padding-left whatever the marker is.
//
// The editor's number was MEASURED, not reasoned about — Chromium lays
// `.ProseMirror ol { padding-left: 1.5em }` out with its text at 21px for a
// bullet, a 3-item list and a 10-item list alike, because a marker too wide for
// the padding overflows to its LEFT rather than displacing the text. So the
// read view's inset has to be free to go negative; clamping it at zero
// reintroduced the jump at ten items.
describe('rendered list text lands on the editor’s indent', () => {
    const scale = markdownScale('description')
    // What HelpRenderer.list computes: the marker box is laid out after the
    // wrapper's margin, so the text starts at margin + box.
    const textStart = (ordered: boolean, startIndex: number, length: number) => {
        const box = markerBoxWidth(ordered, scale.bodySize, startIndex, length)
        return scale.listIndent - box + box
    }

    it.each([
        ['bullet', false, 1, 3],
        ['ordered 1–3', true, 1, 3],
        ['ordered 1–10', true, 1, 10],
        ['ordered starting at 8', true, 8, 3],
    ] as const)('%s', (_label, ordered, startIndex, length) => {
        expect(textStart(ordered, startIndex, length)).toBe(scale.listIndent)
    })

    // The case that makes the negative inset load-bearing: `"10. "` is 33.6px
    // against a 21px indent, so the wrapper must pull back 12.6px.
    it('pulls the wrapper left when the marker is wider than the indent', () => {
        const box = markerBoxWidth(true, scale.bodySize, 1, 10)
        expect(box).toBeGreaterThan(scale.listIndent)
        expect(scale.listIndent - box).toBeLessThan(0)
    })
})
