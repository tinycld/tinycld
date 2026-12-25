import { NO_NAME } from '@tinycld/core/server/internal/reports/engine/compile/shown'
import { formatDateTimeAt, type Zone } from '@tinycld/core/shared/internal/reports/date-time'
import type { ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import { DEFAULT_DISPLAY, typedLabelText } from '@tinycld/core/shared/internal/reports/format'
import { plainNumber } from '@tinycld/core/shared/internal/reports/money'
import type {
    CellValue,
    ResultRow,
    SelectOption,
} from '@tinycld/core/shared/internal/reports/types'

export const BLANK = '(none)'

/** The label of a row, and its value when a client formats it as a cell. */
export type RowLabel = Pick<ResultRow, 'label' | 'labelType' | 'labelValue' | 'labelCurrency'>

/** A value as plain text, with no format. */
export function plainText(value: CellValue): string {
    if (value === null || value === '') return BLANK
    return typeof value === 'number' ? plainNumber(value) : String(value)
}

const optionName = (value: CellValue, options: readonly SelectOption[] = []) =>
    options.find(option => option.value === value)?.label ?? value

/** The value that shows a record: `null` for no record or a hidden one. */
export function recordLabel(
    hasRecord: boolean,
    value: CellValue,
    options?: readonly SelectOption[]
): CellValue {
    if (!hasRecord) return null
    return value === null || value === '' ? NO_NAME : optionName(value, options)
}

const TYPED: readonly ResultType[] = ['number', 'money', 'percent', 'date', 'datetime']

export function typedLabel(value: CellValue, type: ResultType, currency: string): RowLabel {
    if (value === null || value === NO_NAME) return { label: value ?? BLANK }
    if (type === 'bool') {
        const isTrue = Boolean(value)
        return { label: isTrue ? 'Yes' : 'No', labelType: 'bool', labelValue: isTrue }
    }
    if (type === '' || !TYPED.includes(type)) return { label: plainText(value) }
    return {
        label: plainText(value),
        labelType: type,
        labelValue: value,
        ...(type === 'money' && currency && { labelCurrency: currency }),
    }
}

/** The first column of a row as its label. */
export function firstLabel(
    value: CellValue,
    type: ResultType,
    options?: readonly SelectOption[]
): string {
    if (type === 'bool' && value !== null) return value ? 'Yes' : 'No'
    return plainText(optionName(value, options))
}

const FIGURES: readonly ResultType[] = ['number', 'money', 'percent']

const UTC: Zone = { name: 'UTC', changes: [] }

// The server has no Intl and a label has no reader's zone, so the text says that its time is in UTC
function instantText(value: CellValue): string {
    const at = typeof value === 'number' ? new Date(value) : null
    const text = at ? at.toISOString() : String(value)
    const shown = formatDateTimeAt(text, UTC, true)
    return shown === text ? text : `${shown} UTC`
}

/** A label in a text of the engine, as a client shows it. */
export function labelText(value: CellValue, type: ResultType, currency: string): string {
    if (value === null || value === '') return ''
    if (type === 'datetime') return instantText(value)
    if (type === '') return String(value)
    // SQLite gives a truth as 0 or 1, and the label of an option as a text
    if (type === 'bool') return typedLabelText(type, Boolean(value), currency, DEFAULT_DISPLAY)
    const isFigure = FIGURES.includes(type) && Number.isFinite(Number(value))
    return typedLabelText(type, isFigure ? Number(value) : value, currency, DEFAULT_DISPLAY)
}
