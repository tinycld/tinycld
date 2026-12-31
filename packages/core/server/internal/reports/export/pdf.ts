// The HTML of the PDF: a header, the notices, then the rows that the view shows
// in one table for each set of columns. `convert.file` makes the PDF from it. The layout needs all rows, so the
// writer keeps their texts (a PDF has at most 10,000 rows) and gives the file at `finish`.

import { PackedList, TooLarge } from '@tinycld/core/server/internal/reports/packed'
import { formatDateTimeAt } from '@tinycld/core/shared/internal/reports/date-time'
import {
    cellDisplay,
    hasDateTimeColumn,
    headingText,
    rowLabelText,
    shownColumns,
} from '@tinycld/core/shared/internal/reports/format'
import {
    CELL_TONES,
    type Notice,
    type ResultColumn,
    type ResultRow,
} from '@tinycld/core/shared/internal/reports/types'
import { headerText } from './format'
import { INDENT_PT, labelWidth, pdfLayout, textWidth } from './pdf-layout'
import { replaceEach } from './replace-each'
import { cellFormat, type ExportSheet, type ExportWriter, noticeLines, rowView } from './sheet'

/** What the page shows beside the report. */
export interface PdfPage {
    /** When the file is made. */
    made: Date
    /** The brand color as #rrggbb; another text gives the default. */
    color?: string
    /** The logo as a `data:` URI of a PNG, JPEG or WebP image; another text gives none. */
    logo?: string
}

// The accent of the emails of a deployment
const DEFAULT_COLOR = '#0d9488'
const COLOR = /^#[0-9a-fA-F]{6}$/
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/

const ENTITIES: Readonly<Record<string, string>> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
}
// NUL and the other control characters that HTML does not take
const CONTROL = /(?![\t\n\r])\p{Cc}/gu

const escapeHtml = (text: string) =>
    replaceEach(
        replaceEach(text, CONTROL, () => '\ufffd'),
        /[&<>"']/g,
        ch => ENTITIES[ch] ?? ch
    )

// A CSS string: letters, digits, spaces and , . : as they are, any other character as a hex escape.
function cssString(text: string): string {
    const escaped = text.replace(
        /[^a-zA-Z0-9 ,.:]/gu,
        ch => `\\${(ch.codePointAt(0) ?? 0).toString(16).padStart(6, '0')}`
    )
    return `"${escaped}"`
}

const ROW_CLASS: Partial<Record<ResultRow['kind'], string>> = {
    group: 'semibold',
    computed: 'semibold',
    subtotal: 'rule',
    total: 'rule-heavy',
}

const FIGURES = ['money', 'number', 'percent']
const isFigure = (column: ResultColumn) =>
    FIGURES.includes(column.type) || column.totalType === 'money'

const classes = (names: readonly string[]) =>
    names.length > 0 ? ` class="${names.join(' ')}"` : ''

// The memory of a call has the plan of the report, the rows and the document at one time, and then the PDF.
// The converter has 1,024 MiB of address space on Linux, and no limit on a Mac. A byte of a long text needs up to 300 bytes.
// `docs/v1/call-memory.md` has what the largest reports need
const MOST_ROW_BYTES = 2 * 1024 * 1024
const MOST_HTML = 2.5 * 1024 * 1024
/** The cells of all tables. The converter needs about 12 KiB for each one: an interim for G170 of FERROBASE-GAPS.md. */
const MOST_CELLS = 50_000
/** The length of the text that becomes bytes at one time. */
const PART = 32 * 1024

interface PrintedRow {
    className: string
    label: string
    depth: number
    /** Each cell's markup, by figure column. */
    cells: string[]
}

/** The space at each side of a cell. */
const CELL_PT = 4

/**
 * Each length is a point, and `px` is its unit here: the converter writes a CSS pixel as a point, so with `pt` the page is
 * 4/3 too large (https://github.com/nathanstitt/omnidoc/issues/218). When that is corrected, the page of these numbers is
 * too small, and the test of its size fails: then write `pt`. The page has its size in numbers for the same reason, and its
 * margin because the default one is 0.
 */
function styleSheet(isLandscape: boolean, size: number, brand: string, made: string): string {
    return `
@page {
    size: ${isLandscape ? '792px 612px' : '612px 792px'};
    margin: 36px;
    @bottom-left { content: ${cssString(made)}; font-family: sans-serif; font-size: 7px; color: #555555; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: sans-serif; font-size: 7px; color: #555555; }
}
html { font-family: sans-serif; font-size: ${size}px; line-height: 1.25; color: #1a1a1a; background: #ffffff; }
body { margin: 0; }
.header { text-align: center; padding-bottom: 8px; border-bottom: 1px solid ${brand}; margin-bottom: 8px; }
.logo { max-height: 48px; max-width: 180px; margin-bottom: 6px; }
/* Semibold is drawn with font-weight: bold: the bundled fonts have no 600 face. */
.heading { font-size: 12px; font-weight: bold; margin: 0; }
.title { font-size: 15px; font-weight: bold; margin: 2px 0 0 0; }
.line { margin: 2px 0 0 0; color: #444444; }
.notice { margin: 0 0 4px 0; color: #444444; }
.empty { margin: 12px 0 0 0; color: #444444; }
/* With collapsed borders, the head has its line on the first page only: an interim for G168. */
table { width: 100%; border-collapse: separate; border-spacing: 0; }
table.next { page-break-before: always; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
/* Most cells are figures, so a figure has no class: a large report has many thousands of them. */
th, td { padding: 2px ${CELL_PT}px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; vertical-align: top; }
th { font-weight: bold; padding: 3px ${CELL_PT}px; border-bottom: 1px solid ${brand}; vertical-align: bottom; }
.text { text-align: left; white-space: normal; }
tr.semibold td { font-weight: bold; }
tr.rule td { border-top: 0.5px solid #1a1a1a; }
tr.rule-heavy td { border-top: 1.5px solid #1a1a1a; }
/* A cell's tone; a red figure stays red over it, as on screen. */
td.tone-warning { color: #9a5b00; }
td.tone-danger { color: #c62828; }
td.tone-muted { color: #666666; }
td.red { color: #c62828; }
/* A write-in cell is a rule to write on. */
td.write-in { border-bottom: 0.5px solid #1a1a1a; }
`
}

export function createPdfWriter(sheet: ExportSheet, page: PdfPage): ExportWriter {
    const format = cellFormat(sheet)
    const [labelColumn, ...figures] = shownColumns(sheet.columns, sheet.display.hidden)
    const view = rowView(sheet)
    const headings = figures.map(column => headingText(column, format))
    const widths = headings.map(textWidth)
    const printed = new PackedList<PrintedRow>(MOST_ROW_BYTES)

    const cellMarkup = (column: ResultColumn, row: ResultRow, i: number) => {
        const names = isFigure(column) ? [] : ['text']
        const value = view.value(row, column)
        if (value === undefined) return `<td${classes(names)}></td>`
        if (column.writeIn) return `<td${classes([...names, 'write-in'])}></td>`
        const shown = cellDisplay(column, row, value, format)
        widths[i] = Math.max(widths[i] ?? 0, textWidth(shown.text))
        if (shown.isRed) names.push('red')
        const tone = CELL_TONES.find(t => t === row.cells[`${column.id}@tone`])
        if (tone) names.push(`tone-${tone}`)
        return `<td${classes(names)}>${escapeHtml(shown.text)}</td>`
    }

    const keep = (row: ResultRow) => {
        printed.push({
            className: ROW_CLASS[row.kind] ?? '',
            label: rowLabelText(row, format),
            depth: Math.max(row.depth, 0),
            cells: figures.map((column, i) => cellMarkup(column, row, i)),
        })
    }

    function* table(set: readonly number[], heading: string, width: number, isNext: boolean) {
        const cells = set.map(i => {
            const column = figures[i]
            const names = column && isFigure(column) ? [] : ['text']
            return `<th${classes(names)}>${escapeHtml(headings[i] ?? '')}</th>`
        })
        yield `<table${isNext ? ' class="next"' : ''}>\n<thead><tr><th class="text" style="width: ${width}px">${escapeHtml(heading)}</th>${cells.join('')}</tr></thead>\n<tbody>`
        for (const row of printed) {
            const left = CELL_PT + INDENT_PT * row.depth
            const indent = row.depth > 0 ? ` style="padding-left: ${left}px"` : ''
            const label = `<td class="text"${indent}>${escapeHtml(row.label)}</td>`
            const name = row.className ? ` class="${row.className}"` : ''
            yield `<tr${name}>${label}${set.map(i => row.cells[i]).join('')}</tr>`
        }
        yield '</tbody>\n</table>'
    }

    /** The lines of the document. */
    function* document(notices: readonly Notice[]) {
        const header = headerText(sheet)
        const heading = labelColumn ? headingText(labelColumn, format) : ''
        const label = labelWidth(heading, printed)
        const plan = pdfLayout(widths, label)
        // Each set of columns has the label of each row again
        const cells = printed.length * (figures.length + plan.sets.length)
        if (cells > MOST_CELLS) throw new TooLarge()
        const zone = hasDateTimeColumn(shownColumns(sheet.columns, sheet.display.hidden))
            ? `Times in ${sheet.reader.zoneWords}`
            : ''
        const thousands = sheet.display.divideBy1000 ? 'Amounts in thousands' : ''
        const lines = [header.period, ...sheet.specLines, zone, thousands, header.params].filter(
            Boolean
        )
        const { zone: clock, hour12 } = sheet.reader
        const made = formatDateTimeAt(page.made.toISOString(), clock, hour12)
        const brand =
            page.color && COLOR.test(page.color) ? page.color.toLowerCase() : DEFAULT_COLOR
        const logo =
            page.logo && LOGO.test(page.logo)
                ? `\n<img class="logo" src="${page.logo}" alt="">`
                : ''
        yield '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'
        yield `<style>${styleSheet(plan.landscape, plan.pt, brand, made)}</style>`
        yield '</head>\n<body>'
        yield `<div class="header">${logo}`
        yield `<p class="heading">${escapeHtml(sheet.heading)}</p>`
        yield `<p class="title">${escapeHtml(sheet.title)}</p>`
        for (const line of lines) yield `<p class="line">${escapeHtml(line)}</p>`
        yield '</div>'
        for (const line of noticeLines(notices)) yield `<p class="notice">${escapeHtml(line)}</p>`
        if (printed.length === 0) yield `<p class="empty">${escapeHtml(header.empty)}</p>`
        else {
            const width = Math.round(label(plan.pt))
            for (const [i, set] of plan.sets.entries()) yield* table(set, heading, width, i > 0)
        }
        yield '</body>\n</html>'
    }

    return {
        write(batch) {
            for (const row of batch) if (view.keeps(row)) keep(row)
            return []
        },
        finish: notices => {
            const html = encoded(document(notices))
            // The PDF needs their memory
            printed.clear()
            return html
        },
    }
}

/** The lines as bytes, in parts and in one place: the memory of a call does not have the document two times. */
function encoded(lines: Iterable<string>): Uint8Array {
    const encoder = new TextEncoder()
    const bytes = new Uint8Array(MOST_HTML)
    let [text, size] = ['', 0]
    const take = () => {
        const part = encoder.encode(text)
        if (size + part.length > MOST_HTML) throw new TooLarge()
        bytes.set(part, size)
        size += part.length
        text = ''
    }
    for (const line of lines) {
        text += `${line}\n`
        if (text.length > PART) take()
    }
    take()
    return bytes.subarray(0, size)
}
