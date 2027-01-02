// What the writers of an export take. The caller reads it before the first row: the columns of the run, what the
// engine counted, and what the reader asked. The writers know no SQL and no route.

import type { Zone } from '@tinycld/core/shared/internal/reports/date-time'
import { formatDateTimeAt } from '@tinycld/core/shared/internal/reports/date-time'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    type DisplayOptions,
    headingText,
    type NumberFormat,
    shownColumns,
} from '@tinycld/core/shared/internal/reports/format'
import type { ChoiceLabels } from '@tinycld/core/shared/internal/reports/params'
import {
    foldedSections,
    type SubtotalSpec,
    showsCell,
} from '@tinycld/core/shared/internal/reports/row-cells'
import type {
    CellValue,
    Notice,
    ResolvedParam,
    ResultColumn,
    ResultRow,
} from '@tinycld/core/shared/internal/reports/types'

export interface ExportReader {
    /** The reader's zone, with its offsets: the server has no zone data. */
    zone: Zone
    /** The zone in words ("Central Time"), from `timeZoneWords` on the reader's device. */
    zoneWords: string
    hour12: boolean
}

export interface ExportSheet {
    title: string
    /** The source's heading, else the organization's name. */
    heading: string
    /** Every column of the run, the label column first. The writers leave out the hidden ones. */
    columns: readonly ResultColumn[]
    /** The ids of the money columns whose rows hold more than one currency. */
    twoCurrencies: ReadonlySet<string>
    /** False for a run with no detail and no group row: the file has no rows, also no totals. */
    hasRows: boolean
    subtotals: SubtotalSpec
    defs: readonly ParamDef[]
    params: readonly ResolvedParam[]
    /** The shown labels of each choice param from a source, by param id. */
    labels: ReadonlyMap<string, ChoiceLabels>
    /** The definition's own header lines that print. */
    specLines: readonly string[]
    emptyText?: string
    display: DisplayOptions
    reader: ExportReader
}

/**
 * Writes one file in parts. Each `write` takes the next rows of the report in order and gives the next parts of the
 * file; `finish` gives the last one. Join all the parts in order. A writer is for one file.
 */
export interface ExportWriter<Part = Uint8Array> {
    /** Take each part before the next one: the memory of a call does not have the text of many long rows. */
    write(rows: readonly ResultRow[]): Iterable<Part>
    /** `notices`: some are known only after the last row, so a file with its rows in parts has them all at its end. */
    finish(notices: readonly Notice[]): Part
}

/** A text of the file with this length becomes a part. */
export const PART = 128 * 1024

/** One line for each code, with each sentence of the code one time. */
export function noticeLines(notices: readonly Notice[]): string[] {
    const byCode = new Map<string, Set<string>>()
    for (const notice of notices) {
        const sentences = byCode.get(notice.code) ?? new Set<string>()
        for (const sentence of notice.parts ?? [notice.message]) sentences.add(sentence)
        byCode.set(notice.code, sentences)
    }
    return [...byCode.values()].map(sentences => [...sentences].join(' ')).filter(Boolean)
}

export interface SheetColumn {
    column: ResultColumn
    /** The column that names each row's currency, after a money column with two currencies. */
    isCurrency: boolean
}

function hasTwoCurrencies(column: ResultColumn, sheet: ExportSheet): boolean {
    if (column.type !== 'money' && column.totalType !== 'money') return false
    if (column.mixedCurrency) return true
    return (
        !column.currency && column.currencyCell !== undefined && sheet.twoCurrencies.has(column.id)
    )
}

/** The columns of a CSV or Excel file: the shown ones, each mixed money column followed by its currency. */
export function fileColumns(sheet: ExportSheet): SheetColumn[] {
    return shownColumns(sheet.columns, sheet.display.hidden).flatMap((column, i) => {
        const plain = { column, isCurrency: false }
        return i > 0 && hasTwoCurrencies(column, sheet)
            ? [plain, { column, isCurrency: true }]
            : [plain]
    })
}

/** The number options of the reader, with date-times on the reader's clock. */
export function cellFormat({ display, reader }: ExportSheet): NumberFormat {
    const { hidden: _hidden, ...format } = display
    return { ...format, dateTime: value => formatDateTimeAt(value, reader.zone, reader.hour12) }
}

export function columnTitle({ column, isCurrency }: SheetColumn, format: NumberFormat): string {
    const heading = headingText(column, format)
    return isCurrency ? `${heading} currency` : heading
}

/**
 * The rows of one file, in order: `keeps` says if the file has a row (a report with no rows has none, and a folded
 * section hides its computed rows), and `value` gives a cell that the row shows.
 */
export function rowView(sheet: ExportSheet) {
    const groupOnly = sheet.columns.filter(column => column.groupOnly).map(column => column.id)
    // Only a layout has computed rows. Without one, no name of a closed group is kept: a file can have many of them
    const isFolded = sheet.subtotals.layout?.length ? foldedSections() : () => false
    return {
        keeps: (row: ResultRow) => sheet.hasRows && !isFolded(row),
        value: (row: ResultRow, column: ResultColumn): CellValue | undefined =>
            showsCell(row, column.id, sheet.subtotals, groupOnly)
                ? row.cells[column.id]
                : undefined,
    }
}
