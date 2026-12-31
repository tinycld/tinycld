// The Excel file (GO export_xlsx.go): one sheet named after the title, with a header block, an empty row, the column
// headings (frozen), one row for each row of the report, and the notices below them. A text is always a string cell, never a formula. The
// sheet is written row by row into the zip, so the memory holds one batch.

import { cellCurrency, rowLabelText } from '@tinycld/core/shared/internal/reports/format'
import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { headerText, type RawCell, rawCell } from './format'
import { replaceEach } from './replace-each'
import {
    cellFormat,
    columnTitle,
    type ExportSheet,
    type ExportWriter,
    fileColumns,
    noticeLines,
    PART,
    rowView,
    type SheetColumn,
} from './sheet'
import {
    DATE_FORMAT,
    DATE_TIME_FORMAT,
    MONEY_FORMAT,
    percentFormat,
    type Rule,
    sheetStyles,
} from './xlsx-styles'
import { createZip } from './zip'

const MIN_WIDTH = 8
const MAX_WIDTH = 60
/** The most characters of one cell of Excel. */
const MAX_CELL_CHARS = 32_767
const MAX_SHEET_NAME = 31
const INDENT = '  '

// The characters that XML 1.0 does not have, and a surrogate with no partner. Excel reads `_xHHHH_` as the character.
const NOT_XML = /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu
/** One quick test for the texts that `cellXml` leaves as they are, which are most of them. */
const CHANGES = /[^\t\n\u0020-\ud7ff\ue000-\ufffd]|[&<>"_]/
const SURROGATE = /[\ud800-\udfff]/u
const ENTITIES: Readonly<Record<string, string>> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\r': '&#13;',
}

const entities = (text: string) => replaceEach(text, /[&<>"\r]/g, ch => ENTITIES[ch] ?? ch)

function excelCharacter(ch: string): string {
    if (SURROGATE.test(ch)) return '\ufffd'
    return `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`
}

/** The text of a cell as XML. A text that looks like an escape of Excel is escaped itself. */
function cellXml(text: string): string {
    if (!CHANGES.test(text)) return text
    const kept = replaceEach(text, /_(?=x[0-9A-Fa-f]{4}_)/g, () => '_x005F_')
    return entities(replaceEach(kept, NOT_XML, excelCharacter))
}

// Cuts at a count of UTF-16 units, as Excel counts, and not inside a pair.
function cutText(text: string, max: number): string {
    if (text.length <= max) return text
    const last = text.charCodeAt(max - 1)
    return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max)
}

const trimName = (name: string) => name.trim().replace(/^'+|'+$/g, '')

/** The title as a sheet name of Excel; "Report" when nothing is left or for "History", which Excel keeps. */
export function sheetName(title: string): string {
    const kept = title.replace(NOT_XML, '').replace(/[/\\?*[\]:]|\p{Cc}/gu, '')
    const name = trimName(cutText(trimName(kept), MAX_SHEET_NAME))
    return name === '' || name.toLowerCase() === 'history' ? 'Report' : name
}

function columnLetters(index: number): string {
    const rest = Math.floor(index / 26)
    return (rest > 0 ? columnLetters(rest - 1) : '') + String.fromCharCode(65 + (index % 26))
}

// The day number of Excel: day 1 is 1900-01-01, and Excel counts a 29 February 1900 that was not. Null before 1900.
function serialOf(day: string): number | null {
    const year = Number(day.slice(0, 4))
    if (year < 1900) return null
    const ms =
        Date.UTC(year, Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) -
        Date.UTC(1899, 11, 30)
    const days = ms / 86_400_000
    return days < 61 ? days - 1 : days
}

interface Value {
    /** The type and the value of the cell, after its reference and style. */
    body: string
    format: string
    /** The text whose length the column's width fits. */
    shown: string
}

function textValue(text: string): Value {
    const cut = cutText(text, MAX_CELL_CHARS)
    return {
        body: ` t="inlineStr"><is><t xml:space="preserve">${cellXml(cut)}</t></is></c>`,
        format: '',
        shown: cut,
    }
}

const numberValue = (value: number, format: string, shown: string): Value => ({
    body: `><v>${value}</v></c>`,
    format,
    shown,
})

function dateValue({ kind, text }: RawCell): Value {
    const serial = serialOf(text)
    if (serial === null) return textValue(text)
    if (kind === 'date') return numberValue(serial, DATE_FORMAT, text)
    const minutes = Number(text.slice(11, 13)) * 60 + Number(text.slice(14, 16))
    return numberValue(serial + minutes / 1440, DATE_TIME_FORMAT, text)
}

function typedValue(cell: RawCell, places: number): Value | null {
    switch (cell.kind) {
        case 'money':
            return numberValue(Number(cell.text), MONEY_FORMAT, cell.text)
        case 'number':
            // The general format writes each digit that it can
            return numberValue(Number(cell.text), '', cell.text)
        case 'percent':
            return numberValue(Number(cell.text) / 100, percentFormat(places), cell.text)
        case 'date':
        case 'datetime':
            return dateValue(cell)
        case 'bool':
            return {
                body: ` t="b"><v>${cell.text === 'TRUE' ? 1 : 0}</v></c>`,
                format: '',
                shown: cell.text,
            }
        case 'text':
            return cell.text === '' ? null : textValue(cell.text)
    }
}

const STRONG_KINDS = ['group', 'subtotal', 'computed', 'total']
const RULE_OF: Partial<Record<ResultRow['kind'], Rule>> = { subtotal: 'thin', total: 'medium' }

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

const relationships = (entries: readonly [type: string, target: string][]) =>
    `${XML}<Relationships xmlns="${PACKAGE}/relationships">${entries
        .map(
            ([type, target], i) =>
                `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${type}" Target="${target}"/>`
        )
        .join('')}</Relationships>`

export const SHEET_FILE = 'xl/worksheets/sheet1.xml'

/** The files of the zip before the sheet. */
function fixedFiles(title: string, styles: string): XlsxWriter['files'] {
    return [
        [
            '[Content_Types].xml',
            `${XML}<Types xmlns="${PACKAGE}/content-types">` +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>` +
                `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>` +
                `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/></Types>`,
        ],
        ['_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']])],
        [
            'xl/workbook.xml',
            `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>` +
                `<sheet name="${entities(sheetName(title))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ],
        [
            'xl/_rels/workbook.xml.rels',
            relationships([
                ['worksheet', 'worksheets/sheet1.xml'],
                ['styles', 'styles.xml'],
            ]),
        ],
        ['xl/styles.xml', styles],
    ]
}

function formatsOf(columns: readonly SheetColumn[]): string[] {
    // A link's label and a total of another type can bring each format to each column
    const places = columns.map(({ column }) => percentFormat(column.scale ?? 1))
    return [MONEY_FORMAT, DATE_FORMAT, DATE_TIME_FORMAT, ...places]
}

/** It gives the XML of the sheet. The zip has `files` before it. */
export interface XlsxWriter extends ExportWriter<string> {
    readonly files: readonly (readonly [name: string, xml: string])[]
}

export function createXlsxWriter(sheet: ExportSheet): XlsxWriter {
    const format = cellFormat(sheet)
    const columns = fileColumns(sheet)
    const letters = columns.map((_, i) => columnLetters(i))
    const styles = sheetStyles(formatsOf(columns))
    const rows = rowView(sheet)
    const header = headerText(sheet)
    const titles = columns.map(column => columnTitle(column, format))
    const lines = [sheet.heading, sheet.title, header.period, ...sheet.specLines, header.params]
    // An empty row follows the header block
    const headingRow = lines.length + 2
    const widths = titles.map(title => [...title].length)
    let rowNumber = headingRow
    let isStarted = false

    // The widths come before the rows in the file, so the rows of its first part set them
    const fit = (column: number, text: string) => {
        if (isStarted) return
        // A character has at most two units, so this start is enough for the largest width
        const { length } = [...text.slice(0, 2 * MAX_WIDTH)]
        widths[column] = Math.max(widths[column] ?? 0, length)
    }

    const textCell = (column: number, n: number, style: number, text: string) =>
        `<c r="${letters[column]}${n}" s="${style}"${textValue(text).body}`

    const headRows = () => {
        let out = ''
        for (const [i, text] of lines.entries()) {
            if (text === '') continue
            out += `<row r="${i + 1}">${textCell(0, i + 1, styles.of('', i < 2, ''), text)}</row>`
        }
        const bold = styles.of('', true, '')
        const headings = titles.map((title, i) => textCell(i, headingRow, bold, title)).join('')
        return `${out}<row r="${headingRow}">${headings}</row>`
    }

    const columnValue = ({ column, isCurrency }: SheetColumn, row: ResultRow): Value | null => {
        const value = rows.value(row, column)
        const hasBlankText = value === null && typeof row.cells[`${column.id}@blank`] === 'string'
        if (value === undefined || (value === null && !hasBlankText) || column.writeIn) return null
        if (isCurrency) {
            const code = cellCurrency(column, row)
            return code === '' ? null : textValue(code)
        }
        return typedValue(rawCell(column, row, value, sheet.reader.zone), column.scale ?? 1)
    }

    const rowXml = (row: ResultRow) => {
        rowNumber += 1
        const isBold = STRONG_KINDS.includes(row.kind)
        const rule = RULE_OF[row.kind] ?? ''
        const plain = styles.of('', isBold, rule)
        const label = INDENT.repeat(Math.max(row.depth, 0)) + rowLabelText(row, format)
        fit(0, label)
        const labelValue = label === '' ? null : textValue(label)
        let cells = ''
        for (const [i, column] of columns.entries()) {
            const value = i === 0 ? labelValue : columnValue(column, row)
            if (value) {
                if (i > 0) fit(i, value.shown)
                cells += `<c r="${letters[i]}${rowNumber}" s="${styles.of(value.format, isBold, rule)}"${value.body}`
            } else if (isBold) {
                // The rule and the weight go over the whole row
                cells += `<c r="${letters[i]}${rowNumber}" s="${plain}"/>`
            }
        }
        const rowStyle = isBold ? ` s="${plain}" customFormat="1"` : ''
        return `<row r="${rowNumber}"${rowStyle}>${cells}</row>`
    }

    const sheetStart = () => {
        const cols = widths
            .map((longest, i) => {
                const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2))
                return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
            })
            .join('')
        return (
            `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0">` +
            `<pane ySplit="${headingRow}" topLeftCell="A${headingRow + 1}" activePane="bottomLeft" state="frozen"/>` +
            `</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>`
        )
    }

    // The start of the sheet comes with the first rows
    const take = (body: string) => {
        if (isStarted) return body
        isStarted = true
        return sheetStart() + headRows() + body
    }

    return {
        files: fixedFiles(sheet.title, styles.xml),
        *write(batch) {
            let body = ''
            for (const row of batch) {
                if (rows.keeps(row)) body += rowXml(row)
                if (body.length < PART) continue
                yield take(body)
                body = ''
            }
            if (body !== '') yield take(body)
        },
        finish(notices) {
            let body = ''
            const textRow = (text: string) => {
                rowNumber += 1
                const cell = textCell(0, rowNumber, styles.of('', false, ''), text)
                body += `<row r="${rowNumber}">${cell}</row>`
            }
            // A report with no rows says why in the first row under the headings
            if (!sheet.hasRows) textRow(header.empty)
            // An empty row keeps the notices apart from the table
            rowNumber += 1
            for (const line of noticeLines(notices)) textRow(line)
            return take(`${body}</sheetData></worksheet>`)
        },
    }
}

/** The bytes of the Excel file. `texts` are all the parts of the sheet, from its writer. */
export async function* xlsxBytes(
    files: XlsxWriter['files'],
    texts: AsyncGenerator<string, void>
): AsyncGenerator<Uint8Array, void> {
    try {
        // Before the first bytes, because an error of the first rows still changes the status of the answer
        let part = await texts.next()
        const sheet = async function* () {
            for (; !part.done; part = await texts.next()) yield part.value
        }
        const zip = createZip()
        for (const [name, xml] of files) yield* zip.file(name, [xml])
        yield* zip.file(SHEET_FILE, sheet())
        yield zip.end()
    } finally {
        // For an early end
        await texts.return()
    }
}
