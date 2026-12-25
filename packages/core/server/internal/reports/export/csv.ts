// The CSV file (GO export_csv.go): UTF-8 with a byte order mark, commas, CRLF lines, quoted by RFC 4180. One line of
// headings, then one line for each row: the row's label, then the raw value of each cell. The notices are the last lines.

import { cellCurrency, rowLabelText } from '@tinycld/core/shared/internal/reports/format'
import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { type RawCell, rawCell } from './format'
import {
    cellFormat,
    columnTitle,
    type ExportSheet,
    type ExportWriter,
    fileColumns,
    noticeLines,
    PART,
    rowView,
} from './sheet'

const BOM = '\ufeff'
// A spreadsheet runs a text that starts with one of these as a formula.
const FORMULA = /^[=+\-@\t\r\n]/
const NEEDS_QUOTES = /[",\r\n]|^\p{White_Space}|^\\\.$/u

export function csvGuard(text: string): string {
    return FORMULA.test(text) ? `'${text}` : text
}

// Each line break in a field is written as CRLF, also a lone carriage return.
function csvField(text: string): string {
    if (!NEEDS_QUOTES.test(text)) return text
    // Texts and no patterns: see `replaceEach`
    const lines = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\n', '\r\n')
    return `"${lines.replaceAll('"', '""')}"`
}

// Only a text is guarded: a negative amount stays a number.
const rawField = (cell: RawCell) => csvField(cell.kind === 'text' ? csvGuard(cell.text) : cell.text)
const textField = (text: string) => csvField(csvGuard(text))

export function csvLine(cells: readonly RawCell[]): string {
    return `${cells.map(rawField).join(',')}\r\n`
}

export function createCsvWriter(sheet: ExportSheet): ExportWriter {
    const format = cellFormat(sheet)
    const all = fileColumns(sheet)
    const [, ...columns] = all
    const rows = rowView(sheet)
    const encoder = new TextEncoder()
    const headings = all.map(c => textField(columnTitle(c, format))).join(',')
    let pending = `${BOM}${headings}\r\n`

    const line = (row: ResultRow) => {
        let out = textField(rowLabelText(row, format))
        for (const { column, isCurrency } of columns) {
            const value = rows.value(row, column)
            if (isCurrency) {
                out += `,${value === undefined || value === null ? '' : textField(cellCurrency(column, row))}`
            } else if (value === undefined || column.writeIn) {
                out += ','
            } else {
                out += `,${rawField(rawCell(column, row, value, sheet.reader.zone))}`
            }
        }
        return `${out}\r\n`
    }
    const take = (text: string) => {
        const bytes = encoder.encode(pending + text)
        pending = ''
        return bytes
    }

    return {
        *write(batch) {
            let text = ''
            for (const row of batch) {
                if (rows.keeps(row)) text += line(row)
                if (text.length < PART) continue
                yield take(text)
                text = ''
            }
            if (pending + text !== '') yield take(text)
        },
        finish(notices) {
            const lines = noticeLines(notices).map(text => `${textField(text)}\r\n`)
            // The empty line keeps them apart from the rows
            return take(lines.length > 0 ? `\r\n${lines.join('')}` : '')
        },
    }
}
