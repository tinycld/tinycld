import { describe, expect, it } from 'vitest'
import { pdfLayout } from './pdf-layout'

const fixed = (width: number) => () => width
const textLabel = (textWidth: number) => (pt: number) =>
    Math.min(240, Math.max(120, textWidth * pt + 8))
const widthOf = (widths: number[], set: number[], label: number, pt: number) =>
    set.reduce((total, i) => total + (widths[i] ?? 0) * pt + 8, label)

describe('pdfLayout', () => {
    it.each([
        ['portrait at 9', [10, 10], false, 9],
        ['landscape at 9', [25, 25], true, 9],
        ['landscape at 8 only', [35, 35], true, 8],
        ['landscape at 7 only', [40, 40], true, 7],
    ])('fits %s', (_name, widths, landscape, pt) => {
        expect(pdfLayout(widths, fixed(120))).toEqual({ landscape, pt, sets: [[0, 1]] })
    })

    it('measures the label column at each size', () => {
        const plan = pdfLayout(Array(8).fill(7.5), textLabel(27.5))
        expect(plan).toEqual({ landscape: true, pt: 7, sets: [[0, 1, 2, 3, 4, 5, 6, 7]] })
    })

    it('splits the columns into full sets, in order', () => {
        const label = (pt: number) => (pt === 7 ? 120 : 240)
        const widths = Array(10).fill(20)
        const plan = pdfLayout(widths, label)
        expect(plan.pt).toBe(7)
        expect(plan.sets.length).toBeGreaterThan(1)
        expect(plan.sets.flat()).toEqual(widths.map((_, i) => i))
        for (const [n, set] of plan.sets.entries()) {
            expect(widthOf(widths, set, 120, 7)).toBeLessThanOrEqual(720)
            const next = plan.sets[n + 1]?.[0]
            if (next !== undefined)
                expect(widthOf(widths, [...set, next], 120, 7)).toBeGreaterThan(720)
        }
    })

    it('gives a column that is too wide a set of its own', () => {
        expect(pdfLayout([10, 200, 10], fixed(120)).sets).toContainEqual([1])
    })
})
