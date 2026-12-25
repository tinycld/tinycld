// How the PDF lays its table out (GO export_pdf_layout.go): the orientation of the page, the type size, and the sets
// of columns, each printed as its own table beside the label column.

const PORTRAIT_WIDTH = 540
const LANDSCAPE_WIDTH = 720
const LARGEST_PT = 9
const SMALLEST_PT = 7
const COLUMN_PADDING = 8
const LABEL_MIN_PT = 120
const LABEL_MAX_PT = 240
/** The indent of a row label for each depth level. */
export const INDENT_PT = 12

export interface PdfPlan {
    landscape: boolean
    pt: number
    sets: number[][]
}

const NARROW = /[0-9+\-−.,:/%()$ ]/

/** A text's width at 1 pt: 0.5 for a digit, sign or separator, 0.55 for another character. */
export function textWidth(text: string): number {
    let width = 0
    for (const ch of text) width += NARROW.test(ch) ? 0.5 : 0.55
    return width
}

/** The label column's width at a type size: its widest text with its indent, within 120 to 240 pt. */
export function labelWidth(heading: string, rows: Iterable<{ label: string; depth: number }>) {
    /** The widest label of each depth. */
    const measured = new Map<number, number>()
    for (const { label, depth } of rows) {
        measured.set(depth, Math.max(measured.get(depth) ?? 0, textWidth(label)))
    }
    return (pt: number) => {
        let widest = textWidth(heading) * pt
        for (const [depth, width] of measured) {
            widest = Math.max(widest, width * pt + INDENT_PT * depth)
        }
        return Math.min(LABEL_MAX_PT, Math.max(LABEL_MIN_PT, widest + COLUMN_PADDING))
    }
}

// The columns at 7 pt, in order, each set as full as the room beside the label column allows. A column that is wider
// than the room gets a set of its own.
function columnSets(widths: readonly number[], room: number): number[][] {
    const sets: number[][] = []
    let set: number[] = []
    let used = 0
    for (const [i, w] of widths.entries()) {
        const width = w * SMALLEST_PT + COLUMN_PADDING
        if (set.length > 0 && used + width > room) {
            sets.push(set)
            set = []
            used = 0
        }
        set.push(i)
        used += width
    }
    if (set.length > 0) sets.push(set)
    return sets
}

/** Portrait at 9 pt when all columns fit; else landscape at 9, 8 or 7 pt; else landscape at 7 pt in sets. */
export function pdfLayout(widths: readonly number[], label: (pt: number) => number): PdfPlan {
    const all = widths.map((_, i) => i)
    const tableWidth = (pt: number) =>
        widths.reduce((total, w) => total + w * pt + COLUMN_PADDING, label(pt))
    if (tableWidth(LARGEST_PT) <= PORTRAIT_WIDTH)
        return { landscape: false, pt: LARGEST_PT, sets: [all] }
    for (let pt = LARGEST_PT; pt >= SMALLEST_PT; pt--) {
        if (tableWidth(pt) <= LANDSCAPE_WIDTH) return { landscape: true, pt, sets: [all] }
    }
    return {
        landscape: true,
        pt: SMALLEST_PT,
        sets: columnSets(widths, LANDSCAPE_WIDTH - label(SMALLEST_PT)),
    }
}
