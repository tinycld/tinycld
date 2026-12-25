import { NO_NAME } from '@tinycld/core/server/internal/reports/engine/compile/shown'
import { isIsoDay, shortDay } from '@tinycld/core/shared/internal/reports/dates'
import type { ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import {
    formatMoney,
    groupDigits,
    plainNumber,
    roundedDecimal,
} from '@tinycld/core/shared/internal/reports/money'
import type {
    CellValue,
    FieldType,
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

/** As `formatNumber` of the client: groups of three digits, and six decimals or less. */
function numberText(value: number): string {
    const sign = value < 0 ? '-' : ''
    if (Number.isSafeInteger(value)) return `${sign}${groupDigits(Math.abs(value))}`
    const [whole, fraction] = roundedDecimal(Math.abs(value), 6)
    const places = fraction.replace(/0+$/, '')
    return `${sign}${groupDigits(whole)}${places && `.${places}`}`
}

const isFigure = (type: FieldType | '') =>
    type === 'number' || type === 'money' || type === 'percent'

/** A label in a text of the engine: a value as an export writes it. */
export function labelText(value: CellValue, type: ResultType, currency: string): string {
    if (value === null || value === '') return ''
    if (isFigure(type)) {
        const number = typeof value === 'string' ? Number(value) : value
        if (typeof number !== 'number' || !Number.isFinite(number)) return String(value)
        if (type === 'money') return formatMoney(number, currency)
        return type === 'percent' ? `${number.toFixed(1)}%` : numberText(number)
    }
    if (type === 'date' && typeof value === 'string' && isIsoDay(value)) return shortDay(value)
    if (type === 'bool') return value ? 'Yes' : 'No'
    return String(value)
}
