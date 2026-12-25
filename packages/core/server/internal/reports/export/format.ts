// The text of an export. A cell of the PDF reads as on screen (`cellDisplay` of the shared module); a CSV and an
// Excel file have the raw value of each cell (GO export_format.go RawCell).

import { roundHalfAwayToWhole } from '@tinycld/core/shared/internal/lib/forms/expression'
import { wallTimeAt, type Zone } from '@tinycld/core/shared/internal/reports/date-time'
import { bucketWords, isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    BLANK_LINK_LABEL,
    cellType,
    REPORT_AMOUNT_ERROR,
} from '@tinycld/core/shared/internal/reports/format'
import {
    MAX_STORED_AMOUNT,
    plainNumber,
    textFromCents,
} from '@tinycld/core/shared/internal/reports/money'
import {
    chipText,
    emptyMessage,
    firstDateParam,
    type ParamValue,
    periodWords,
} from '@tinycld/core/shared/internal/reports/params'
import {
    type CellValue,
    type FieldType,
    isBucketLabelType,
    type ResolvedParam,
    type ResultColumn,
    type ResultRow,
} from '@tinycld/core/shared/internal/reports/types'
import type { ExportSheet } from './sheet'

export type RawKind = 'money' | 'number' | 'percent' | 'date' | 'datetime' | 'bool' | 'text'

/** A cell's raw value as a CSV writes it, and its kind, from which the Excel writer types the cell. */
export interface RawCell {
    kind: RawKind
    text: string
}

const asText = (text: string): RawCell => ({ kind: 'text', text })

function numberCell(column: ResultColumn, type: FieldType, value: number): RawCell {
    if (isBucketLabelType(type)) return asText(bucketWords(type, value))
    if (type === 'money') {
        if (!Number.isFinite(value) || Math.abs(value) > MAX_STORED_AMOUNT)
            return asText(REPORT_AMOUNT_ERROR)
        return { kind: 'money', text: textFromCents(roundHalfAwayToWhole(value) || 0) }
    }
    if (!Number.isFinite(value)) return asText('')
    const kind = type === 'percent' || column.format === 'percent' ? 'percent' : 'number'
    return { kind, text: plainNumber(value) }
}

function dateTimeCell(value: string, zone: Zone): RawCell {
    if (isIsoDay(value)) return { kind: 'date', text: value }
    const wall = wallTimeAt(value, zone)
    return wall ? { kind: 'datetime', text: `${wall.day} ${wall.clock}` } : asText(value)
}

function stringCell(column: ResultColumn, type: FieldType, value: string, zone: Zone): RawCell {
    if (type === 'datetime') return dateTimeCell(value, zone)
    if (type === 'date' && isIsoDay(value.slice(0, 10)))
        return { kind: 'date', text: value.slice(0, 10) }
    if (isBucketLabelType(type)) return asText(bucketWords(type, value))
    if (type === 'select')
        return asText(column.options?.find(o => o.value === value)?.label ?? value)
    return asText(value)
}

// A link's cell is its record's label, typed as the label field; a blank link of a detail row reads (none).
function linkCell(
    column: ResultColumn,
    labelCell: string,
    row: ResultRow,
    value: CellValue,
    zone: Zone
): RawCell {
    const label = row.cells[labelCell]
    if (label === null || label === undefined || label === '') {
        return asText(value === null && row.kind !== 'detail' ? '' : BLANK_LINK_LABEL)
    }
    const labelColumn: ResultColumn = {
        id: labelCell,
        label: column.label,
        type: column.labelType ?? 'text',
        currencyCell: column.labelCurrencyCell,
    }
    return rawCell(labelColumn, row, label, zone)
}

export function rawCell(
    column: ResultColumn,
    row: ResultRow,
    value: CellValue,
    zone: Zone
): RawCell {
    const blank = value === null ? row.cells[`${column.id}@blank`] : undefined
    if (typeof blank === 'string') return asText(blank)
    const type = cellType(column, row)
    if (column.labelCell && type === 'relation')
        return linkCell(column, column.labelCell, row, value, zone)
    if (value === null) return asText('')
    if (typeof value === 'number') return numberCell(column, type, value)
    if (typeof value === 'boolean') return { kind: 'bool', text: value ? 'TRUE' : 'FALSE' }
    return stringCell(column, type, value, zone)
}

// The value of a param as its chip reads it, from the value that the run resolved.
function paramValue(def: ParamDef, resolved: ResolvedParam | undefined): ParamValue | null {
    if (!resolved || resolved.unset) return null
    const { value, list, groups, from, to } = resolved
    switch (def.type) {
        case 'choice':
            return {
                kind: 'choice',
                values: list ?? (typeof value === 'string' ? [value] : []),
                groups,
            }
        case 'text':
            return { kind: 'text', text: String(value) }
        case 'number':
            return typeof value === 'number' ? { kind: 'number', number: value } : null
        case 'amount':
            return typeof value === 'object'
                ? { kind: 'amount', cents: value.amount, currency: value.currency }
                : null
        case 'dateRange':
            return from && to ? { kind: 'range', from, to } : { kind: 'preset', preset: 'allDates' }
        case 'date':
        case 'asOf':
            return typeof value === 'string' && isIsoDay(value) ? { kind: 'day', day: value } : null
    }
}

/** The lines above the rows: the period in words, the line of the other params, and the text of no rows. */
export function headerText({ defs, params, labels, emptyText }: ExportSheet) {
    const resolvedOf = (def: ParamDef) => params.find(p => p.id === def.id)
    const period = firstDateParam(defs)
    const resolved = period && resolvedOf(period)
    return {
        period: periodWords(period, resolved) ?? '',
        params: defs
            .filter(def => def !== period)
            .map(def => chipText(def, paramValue(def, resolvedOf(def)), labels.get(def.id)))
            .join(' · '),
        empty: emptyMessage(period, resolved, emptyText),
    }
}
