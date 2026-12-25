import type { Aggregate, SelectOption } from '@tinycld/core/shared/internal/reports/types'
import type { Currency } from './currency'
import type { BoundPath, ResultType } from './plan'
import { Refused } from './problems'
import type { SourceDefinition } from './sources'

/** What the checks know of the value of a formula before a run. */
export interface Value {
    type: ResultType
    /** A list for `in`, or the days of a date range param for `between`. */
    form?: 'list' | 'range'
    /** It has a running value or a percent, which the engine computes after the totals. */
    isRunning?: boolean
    currency?: Currency
    /** The source of the record whose id it is. */
    target?: SourceDefinition
    /** The options of a select, whose label a reader sees. */
    options?: readonly SelectOption[]
    /** The results of an `if` with different options: the value is the shown text. */
    isShownText?: boolean
    /** A text that the definition gives. */
    literal?: string
}

export const isNumeric = (type: ResultType) =>
    type === 'number' || type === 'money' || type === 'percent' || type === 'bool' || type === ''

/** A number, an amount or a percent: what a total row can show. */
export const isFigure = (type: ResultType) => isNumeric(type) && type !== 'bool'

export const isDay = (type: ResultType) =>
    type === 'date' || type === 'datetime' || type === 'text' || type === ''

const isText = (type: ResultType) => type === 'text' || type === 'select' || type === 'relation'

export const isCondition = (type: ResultType) => type === 'bool' || type === ''

export function isComparable(a: ResultType, b: ResultType): boolean {
    if (a === '' || b === '' || a === b) return true
    return (isNumeric(a) && isNumeric(b)) || (isDay(a) && isDay(b)) || (isText(a) && isText(b))
}

export function hasOrder(a: ResultType, b: ResultType): boolean {
    if (isNumeric(a) && isNumeric(b)) return true
    return (isDay(a) || isText(a)) && (isDay(b) || isText(b))
}

/** The one type of these results, or null when they are of different kinds. An amount wins over a number. */
export function commonType(values: readonly Value[]): ResultType | null {
    let common: ResultType = ''
    for (const { type } of values) {
        if (type === '') continue
        if (common === '') common = type
        else if (!isComparable(common, type)) return null
        else if (type === 'money') common = 'money'
    }
    return common
}

export function sumType(values: readonly Value[]): ResultType {
    if (values.some(value => value.type === 'money')) return 'money'
    return values.some(value => value.type === 'percent') ? 'percent' : 'number'
}

export function aggregateType(aggregate: Aggregate, type: ResultType, scale: number): ResultType {
    if (aggregate === 'count' || aggregate === 'countDistinct') return 'number'
    if (aggregate === 'avg') return type === 'money' && scale === 0 ? 'money' : 'number'
    return type === 'bool' ? 'number' : type
}

export function checkAggregate(aggregate: Aggregate, type: ResultType, scale: number, at: string) {
    if (aggregate !== 'sum' && aggregate !== 'avg') return
    if (!isNumeric(type)) throw new Refused(at, `${aggregate} needs numbers`)
    if (aggregate === 'avg' && type === 'money' && scale !== 0) {
        throw new Refused(at, 'an average of amounts keeps whole cents: use scale 0')
    }
}

/** An amount has a currency. Each other value has none. */
export function withCurrency(value: Value, currency: Currency | undefined): Value {
    return { ...value, currency: value.type === 'money' ? currency : undefined }
}

export function pathValue({ field, target }: BoundPath, currency?: Currency): Value {
    const options = field.type === 'select' ? field.options : undefined
    return withCurrency({ type: field.type, target, options }, currency)
}

const hasEqualOptions = (a: readonly SelectOption[], b: readonly SelectOption[]) =>
    a.length === b.length &&
    a.every((option, i) => option.value === b[i]?.value && option.label === b[i].label)

/** The options of the results of an `if`: `mixed` when no one list of options is true for each result. */
export function resultOptions(
    results: readonly Value[]
): { options?: readonly SelectOption[] } | 'mixed' {
    const options = results.find(result => result.options?.length)?.options
    for (const result of results) {
        if (result.options?.length) {
            if (options && !hasEqualOptions(options, result.options)) return 'mixed'
        } else if (result.type !== '') {
            if (result.isShownText) return 'mixed'
            if (options && !options.some(option => option.value === result.literal)) return 'mixed'
        }
    }
    return { options }
}
