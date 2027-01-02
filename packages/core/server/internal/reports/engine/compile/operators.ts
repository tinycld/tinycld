import {
    type ColumnBound,
    dayBound,
    textBound,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { shownOf, shownText } from '@tinycld/core/server/internal/reports/engine/compile/shown'
import {
    anyOf,
    type Code,
    codeId,
    conditionOf,
    constantValue,
    type SqlValue,
    UNSET_CONDITION,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    addMonths,
    dayOf,
    dayOfInstant,
    fiscalPeriod,
    fiscalYear,
} from '@tinycld/core/server/internal/reports/engine/sql/days'
import { type Expression, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    add,
    divide,
    multiply,
    round,
    subtract,
} from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import {
    foldText,
    listRows,
    naturalText,
} from '@tinycld/core/server/internal/reports/engine/sql/text'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type { Call } from '@tinycld/core/shared/internal/reports/definition/context'
import type { ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { Value } from '@tinycld/core/shared/internal/reports/definition/values'
import { dayBounds } from '@tinycld/core/shared/internal/reports/zone'

// The SQL of the operators. `applyOperator` checked the values and found the type before.

type Comparison = 'lt' | 'lte' | 'gt' | 'gte'

/** What the place of a formula tells its operators. */
export interface OperatorPlace {
    readonly facts: Facts
    readonly isFilter: boolean
    /** A text has the id of a record here, not its label. */
    readonly isIdText: boolean
}

interface OperatorCall extends Call<SqlValue> {
    /** The type of the result. */
    readonly type: ResultType
    readonly isShownText?: boolean
    readonly isIdText: boolean
}

type Compile = (args: readonly SqlValue[], facts: Facts, call: OperatorCall) => SqlValue

/** `applyOperator` counted the values. */
function at(args: readonly SqlValue[], index: number): SqlValue {
    const arg = args[index]
    if (arg) return arg
    throw new Error('an operator has too few values')
}

/** The day of a value that is the same for each row. */
const constantDay = ({ constant }: SqlValue) =>
    typeof constant === 'string' && isIsoDay(constant) ? constant : undefined

const plain = (a: Expression, op: Comparison, b: Expression): Expression => {
    if (op === 'lt') return sql`(${a} < ${b})`
    if (op === 'lte') return sql`(${a} <= ${b})`
    return op === 'gt' ? sql`(${a} > ${b})` : sql`(${a} >= ${b})`
}

const MIRRORED: Record<Comparison, Comparison> = { lt: 'gt', lte: 'gte', gt: 'lt', gte: 'lte' }

const INSTANT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

/** The instant of a text with a day and a time in UTC, which a definition can hold. */
function instantOf({ constant }: SqlValue): number | undefined {
    if (typeof constant !== 'string' || !INSTANT.test(constant)) return
    return Date.parse(constant.replace(' ', 'T'))
}

const isInstant = ({ type }: SqlValue) => type === 'datetime'

/** An instant is before a day of the reader when it is before the first instant of the day. */
function compareInstant(instant: SqlValue, op: Comparison, other: SqlValue, facts: Facts) {
    if (isInstant(other) || other.type === '') return plain(instant.fragment, op, other.fragment)
    const exact = instantOf(other)
    if (exact !== undefined) return plain(instant.fragment, op, sql`${exact}`)
    const day = constantDay(other)
    if (day === undefined)
        return plain(dayOfInstant(instant.fragment, facts.zone), op, other.fragment)
    const [start, end] = dayBounds(day, facts.zone)
    if (op === 'gte' || op === 'lt') return plain(instant.fragment, op, sql`${start}`)
    return plain(instant.fragment, op === 'gt' ? 'gte' : 'lt', sql`${end}`)
}

function compare(a: SqlValue, op: Comparison, b: SqlValue, facts: Facts): Expression {
    if (isInstant(a)) return compareInstant(a, op, b, facts)
    if (isInstant(b)) return compareInstant(b, MIRRORED[op], a, facts)
    return plain(a.fragment, op, b.fragment)
}

const dayBefore = (day: string) => new Date(dayBounds(day)[0] - 1).toISOString().slice(0, 10)

/** The first and the last day of the fiscal year that ends in `year`. */
function daysOfYear(year: number, startMonth: number) {
    const startOf = (first: number) => {
        const start = new Date(Date.UTC(first, startMonth - 1, 1))
        return start.toISOString().slice(0, 10)
    }
    const first = startMonth > 1 ? year - 1 : year
    return { from: startOf(first), to: dayBefore(startOf(first + 1)) }
}

function boundsOf(a: SqlValue, op: Comparison, b: SqlValue, facts: Facts): ColumnBound[] {
    const isRight = (b.stored && !a.stored) || (b.fiscalYearOf && !a.fiscalYearOf)
    if (isRight) return boundsOf(b, MIRRORED[op], a, facts)
    if (a.fiscalYearOf) {
        // A year of four digits, also with the years beside it
        if (typeof b.constant !== 'number' || b.constant < 1001 || b.constant > 9998) return []
        const { from, to } = daysOfYear(b.constant, facts.fiscalStart)
        const days = { lt: { to: dayBefore(from) }, lte: { to }, gt: { from: to }, gte: { from } }
        return dayBound(a.fiscalYearOf, days[op], facts.zone)
    }
    const day = constantDay(b)
    if (day === undefined) return []
    return dayBound(a.stored, op === 'lt' || op === 'lte' ? { to: day } : { from: day }, facts.zone)
}

const isBefore =
    (op: Comparison): Compile =>
    ([a, b], facts) => {
        if (!a || !b) throw new Error('a comparison has two values')
        return { ...conditionOf(compare(a, op, b, facts)), bounds: boundsOf(a, op, b, facts) }
    }

/** What `eq` compares of its two values: an instant and a day have different forms. */
export function equalSides(a: SqlValue, b: SqlValue, facts: Facts): [Expression, Expression] {
    if (!isInstant(a) && isInstant(b)) {
        const [instant, day] = equalSides(b, a, facts)
        return [day, instant]
    }
    if (!isInstant(a) || isInstant(b) || b.type === '') return [a.fragment, b.fragment]
    const exact = instantOf(b)
    if (exact !== undefined) return [a.fragment, sql`${exact}`]
    return [dayOfInstant(a.fragment, facts.zone), b.fragment]
}

function equal(a: SqlValue, b: SqlValue, facts: Facts): Expression {
    const [left, right] = equalSides(a, b, facts)
    return sql`(${left} IS ${right})`
}

const isEqual: Compile = (args, facts) => {
    const [a, b] = [at(args, 0), at(args, 1)]
    const [stored, other] = a.stored ? [a, b] : [b, a]
    const day = constantDay(other)
    const bounds =
        other.constant === undefined || other.constant === null
            ? []
            : [
                  ...textBound(stored.stored, [other.constant]),
                  ...(day ? dayBound(stored.stored, { from: day, to: day }, facts.zone) : []),
              ]
    return { ...conditionOf(equal(a, b, facts)), bounds }
}

const isOther: Compile = (args, facts) =>
    conditionOf(sql`(NOT ${equal(at(args, 0), at(args, 1), facts)})`)

/** The text of the value is there one time: with two, each level of a deep formula doubles it. */
function isWithin(value: SqlValue, low: SqlValue, high: SqlValue, facts: Facts): Expression {
    if (![value, low, high].some(isInstant))
        return sql`(${value.fragment} BETWEEN ${low.fragment} AND ${high.fragment})`
    const test = (a: SqlValue, from: SqlValue, to: SqlValue) =>
        sql`(${compare(a, 'gte', from, facts)} AND ${compare(a, 'lte', to, facts)})`
    // The name of a column is short, and a subquery for each row costs time
    if (value.stored) return test(value, low, high)
    const held = test(
        { ...value, fragment: sql`a` },
        { ...low, fragment: sql`b` },
        { ...high, fragment: sql`c` }
    )
    return sql`(SELECT ${held}
        FROM (SELECT ${value.fragment} AS a, ${low.fragment} AS b, ${high.fragment} AS c))`
}

const between: Compile = (args, facts) => {
    const [value, low, high] = args
    if (!value || !low) throw new Error('between has two or three values')
    if (low.range) {
        const { from, to } = low.range
        // All dates: a row with no day too
        if (!from) return conditionOf(sql`1`)
        const test = isWithin(value, dayConstant(from), dayConstant(to), facts)
        return { ...conditionOf(test), bounds: dayBound(value.stored, { from, to }, facts.zone) }
    }
    // A date range param with no value
    if (!high) return conditionOf(sql`NULL`)
    const test = isWithin(value, low, high, facts)
    const bounds = [...boundsOf(value, 'gte', low, facts), ...boundsOf(value, 'lte', high, facts)]
    return { ...conditionOf(test), bounds }
}

const dayConstant = (day: string): SqlValue => ({
    type: 'date',
    fragment: sql`${day}`,
    constant: day,
})

const isIn: Compile = args => {
    const [value, { list = [] }] = [at(args, 0), at(args, 1)]
    if (list.length === 0) return conditionOf(sql`0`)
    const test = sql`(${value.fragment} IN ${listRows(list)})`
    return { ...conditionOf(test), bounds: textBound(value.stored, list) }
}

const isEmpty: Compile = args => {
    const { fragment: value } = at(args, 0)
    return conditionOf(sql`(NULLIF(${value}, '') IS NULL)`)
}

const junction =
    (separator: ' AND ' | ' OR '): Compile =>
    args => {
        const known = args.filter(arg => !arg.isUnset)
        if (known.length === 0) return UNSET_CONDITION
        const test = sql`(${sql.join(
            known.map(arg => arg.fragment),
            separator
        )})`
        if (separator === ' OR ') return conditionOf(test)
        return { ...conditionOf(test), bounds: known.flatMap(arg => arg.bounds ?? []) }
    }

const not: Compile = args => {
    const condition = at(args, 0)
    if (condition.isUnset) return UNSET_CONDITION
    // A condition on a blank is false, so its opposite is true
    return conditionOf(sql`(NOT coalesce(${condition.fragment}, 0))`)
}

/** The text of a value, as a reader sees it. */
function textOf(value: SqlValue, { isIdText }: OperatorCall): Expression {
    if (value.target && isIdText) return value.fragment
    if (value.type !== 'datetime') return shownText(value)
    return sql`strftime('%Y-%m-%d %H:%M:%fZ', ${value.fragment} / 1000.0, 'unixepoch')`
}

const contains: Compile = (args, _facts, call) => {
    const [text, part] = [foldText(textOf(at(args, 0), call)), foldText(textOf(at(args, 1), call))]
    return conditionOf(sql`(instr(${text}, ${part}) > 0)`)
}

const startsWith: Compile = (args, _facts, call) => {
    const [text, part] = [foldText(textOf(at(args, 0), call)), foldText(textOf(at(args, 1), call))]
    return conditionOf(sql`(instr(${text}, ${part}) = 1)`)
}

const ofText =
    (make: (text: Expression) => Expression): Compile =>
    (args, _facts, call) => ({ type: 'text', fragment: make(textOf(at(args, 0), call)) })

/** Nothing counts as an empty text. */
const concat: Compile = (args, _facts, call) => {
    const texts = sql.join(
        args.map(arg => textOf(arg, call)),
        ', '
    )
    return { type: 'text', fragment: sql`concat(${texts})` }
}

/** Nothing counts as 0. */
export const numberOf = ({ fragment: value, constant }: SqlValue) =>
    typeof constant === 'number' ? value : sql`coalesce(${value}, 0)`

/** A number that is no amount can have a part of a cent. */
const hasPartOfCent = ({ type, constant }: SqlValue) =>
    (type === 'number' || type === 'percent') && !Number.isInteger(constant)
const wholeCents = (type: ResultType, value: Expression, args: readonly SqlValue[]) =>
    type === 'money' && args.some(hasPartOfCent) ? round(value, 0) : value

const wholePart = (type: ResultType, value: SqlValue) => wholeCents(type, value.fragment, [value])

const fold =
    (combine: (...terms: readonly Expression[]) => Expression): Compile =>
    (args, _facts, { type }) => ({
        type,
        fragment: wholeCents(type, combine(...args.map(numberOf)), args),
    })

const difference: Compile = (args, _facts, { type }) => ({
    type,
    fragment: wholeCents(type, subtract(numberOf(at(args, 0)), numberOf(at(args, 1))), args),
})

const extreme =
    (op: 'min' | 'max'): Compile =>
    (args, _facts, { type }) => {
        const list = sql.join(args.map(numberOf), ', ')
        const found = op === 'min' ? sql`min(${list})` : sql`max(${list})`
        return { type, fragment: wholeCents(type, found, args) }
    }

const div: Compile = (args, _facts, { node, type }) => ({
    type,
    fragment: divide(numberOf(at(args, 0)), numberOf(at(args, 1)), node.scale ?? 0),
})

const rounded: Compile = (args, _facts, { node, type }) => ({
    type,
    fragment: round(numberOf(at(args, 0)), node.scale ?? 0),
})

/** The day of a value, as a text. An instant has the day that the clock of the reader shows. */
export function dayOfValue({ type, fragment: value }: SqlValue, { zone }: Facts): Expression {
    if (type === 'datetime') return dayOfInstant(value, zone)
    return type === 'date' ? value : dayOf(value)
}

const partOfDay =
    (make: (day: Expression, facts: Facts) => Expression): Compile =>
    (args, facts, { type }) => ({ type, fragment: make(dayOfValue(at(args, 0), facts), facts) })

const year = partOfDay(day => sql`CAST(substr(${day}, 1, 4) AS INTEGER)`)
const month = partOfDay(day => sql`CAST(substr(${day}, 6, 2) AS INTEGER)`)
const quarter = partOfDay(day => sql`((CAST(substr(${day}, 6, 2) AS INTEGER) + 2) / 3)`)

const addDays: Compile = (args, facts, { type }) => {
    const [day, count] = [dayOfValue(at(args, 0), facts), numberOf(at(args, 1))]
    return { type, fragment: sql`date(${day}, CAST(${count} AS INTEGER) || ' days')` }
}

const diffDays: Compile = (args, facts, { type }) => {
    const [from, to] = [dayOfValue(at(args, 0), facts), dayOfValue(at(args, 1), facts)]
    return { type, fragment: sql`CAST(julianday(${to}) - julianday(${from}) AS INTEGER)` }
}

/** One of `results`: `choose` gives the SQL that takes the same one of them for each part of a value. */
function oneOf(
    results: readonly SqlValue[],
    { type, isShownText }: OperatorCall,
    choose: (part: (result: SqlValue) => Expression) => Expression
): SqlValue {
    const isLinked = results.some(result => result.target)
    return {
        type,
        fragment: choose(result => wholePart(type, result)),
        ...(isShownText && { shown: choose(shownOf) }),
        ...(isLinked && {
            label: chosen => {
                const labels = new Map(results.map(one => [one, one.label?.(chosen)]))
                const [first] = [...labels.values()].flatMap(label => label ?? [])
                if (!first) throw new Error('a link has a label')
                return {
                    ...first,
                    stored: undefined,
                    fragment: choose(one => labels.get(one)?.fragment ?? sql`NULL`),
                }
            },
        }),
    }
}

const choose: Compile = (args, _facts, call) => {
    const [condition, yes, no] = [at(args, 0), at(args, 1), at(args, 2)]
    return oneOf(
        [yes, no],
        call,
        part => sql`(CASE WHEN ${condition.fragment} THEN ${part(yes)} ELSE ${part(no)} END)`
    )
}

/** Pairs of a condition and a result, and a result for no condition at the end. */
const chooseCase: Compile = (args, _facts, call) => {
    const last = args.length % 2 === 1 ? args.at(-1) : undefined
    const pairs = args.flatMap((condition, i) =>
        i % 2 === 0 && condition !== last ? [{ condition, result: at(args, i + 1) }] : []
    )
    const results = [...pairs.map(({ result }) => result), ...(last ? [last] : [])]
    return oneOf(results, call, part => {
        const none = last ? part(last) : sql`NULL`
        const cases = pairs.map(
            ({ condition, result }) => sql`WHEN ${condition.fragment} THEN ${part(result)}`
        )
        return sql`(CASE ${sql.join(cases, ' ')} ELSE ${none} END)`
    })
}

const coalesce: Compile = (args, _facts, call) => {
    const [only, ...others] = args
    if (only && others.length === 0) return oneOf(args, call, part => part(only))
    const found = oneOf(args, call, part => {
        // A value with no label has the label NULL, and not that of the next value
        const cases = args.map(arg => sql`WHEN ${arg.fragment} IS NOT NULL THEN ${part(arg)}`)
        return sql`(CASE ${sql.join(cases, ' ')} END)`
    })
    const values = sql.join(
        args.map(arg => wholePart(call.type, arg)),
        ', '
    )
    return { ...found, fragment: sql`coalesce(${values})` }
}

/** A comparison of it with the year of a known day bounds the days. */
const yearOfDay: Compile = (args, facts, call) => {
    const day = constantDay(at(args, 0))
    const [year = 0, month = 0] = (day ?? '').split('-').map(Number)
    const isNext = facts.fiscalStart > 1 && month >= facts.fiscalStart
    if (day) return constantValue({ type: call.type }, year + Number(isNext))
    return {
        ...partOfDay((value, { fiscalStart }) => fiscalYear(value, fiscalStart))(args, facts, call),
        fiscalYearOf: at(args, 0).stored,
    }
}

/** `addMonths` of the SQL for a known day, or nothing outside of the years that a day can have. */
function monthsLater(day: string, months: number): string | undefined {
    const [year = 0, month = 0, date = 0] = day.split('-').map(Number)
    const later = year * 12 + month - 1 + months
    const [ofYear, ofMonth] = [Math.floor(later / 12), later % 12]
    if (year < 100 || ofYear < 100 || ofYear > 9999) return
    const last = new Date(Date.UTC(ofYear, ofMonth + 1, 0)).getUTCDate()
    const first = new Date(Date.UTC(ofYear, ofMonth, Math.min(date, last)))
    return first.toISOString().slice(0, 10)
}

const firstDayInSql = partOfDay(day => sql`(substr(${day}, 1, 8) || '01')`)

/** The first day of the month of a known day is a known day too, so a comparison with it makes a bound. */
const firstOfMonth: Compile = (args, facts, call) => {
    const from = at(args, 0)
    const day = constantDay(from)
    const isKnown = day && from.type === 'date'
    const first = isKnown ? monthsLater(`${day.slice(0, 8)}01`, 0) : undefined
    if (first) return constantValue({ type: call.type }, first)
    return firstDayInSql(args, facts, call)
}

/** A known day, such as the end of the period one year before, bounds the days that are compared with it. */
const laterMonth: Compile = (args, facts, { type }) => {
    const [from, { constant: months, fragment }] = [at(args, 0), at(args, 1)]
    const day = constantDay(from)
    const isKnown = day && from.type === 'date' && Number.isInteger(months)
    const later = isKnown ? monthsLater(day, Number(months)) : undefined
    if (later) return constantValue({ type }, later)
    return { type, fragment: addMonths(dayOfValue(from, facts), fragment) }
}

const OPERATORS: ReadonlyMap<string, Compile> = new Map<string, Compile>([
    ['eq', isEqual],
    ['ne', isOther],
    ['lt', isBefore('lt')],
    ['lte', isBefore('lte')],
    ['gt', isBefore('gt')],
    ['gte', isBefore('gte')],
    ['between', between],
    ['in', isIn],
    ['isEmpty', isEmpty],
    ['and', junction(' AND ')],
    ['or', junction(' OR ')],
    ['not', not],
    ['contains', contains],
    ['startsWith', startsWith],
    ['add', fold(add)],
    ['sub', difference],
    ['mul', fold(multiply)],
    ['div', div],
    ['round', rounded],
    ['min', extreme('min')],
    ['max', extreme('max')],
    ['concat', concat],
    ['upper', ofText(text => sql`upper(${text})`)],
    ['lower', ofText(text => sql`lower(${text})`)],
    ['natural', ofText(naturalText)],
    ['year', year],
    ['quarter', quarter],
    ['month', month],
    ['fiscalYear', yearOfDay],
    ['fiscalPeriod', partOfDay((day, { fiscalStart }) => fiscalPeriod(day, fiscalStart))],
    ['startOfMonth', firstOfMonth],
    ['addDays', addDays],
    ['addMonths', laterMonth],
    ['diffDays', diffDays],
    ['if', choose],
    ['case', chooseCase],
    ['coalesce', coalesce],
])

/**
 * The conditions that compare. In a filter, each of these keeps every row when a param in it has no value. `isEmpty` asks for
 * that, so it is not here.
 */
const COMPARISONS = new Set([
    'eq',
    'ne',
    'lt',
    'lte',
    'gt',
    'gte',
    'between',
    'in',
    'contains',
    'startsWith',
])

function codesOf(args: readonly SqlValue[]): Code[] {
    const byId = new Map(args.flatMap(({ code }) => (code ? [[codeId(code), code] as const] : [])))
    return [...byId.values()]
}

/** The SQL of a currency code. An empty code is a code too: its amounts have totals of their own. */
export const codeSql = (code: Code, facts: Facts): Expression =>
    'id' in code ? code.fragment : sql`${facts.currencyOf(code.source) || null}`

const isParamCode = (code: Code) => 'id' in code && code.isParam === true

/**
 * The currency of a figure that is made of these amounts. An amount of a param goes with each currency. The checks let only
 * amounts together whose currencies come from one field: then the first known one is that of the figure.
 */
function sharedCode(codes: readonly Code[]): Code | undefined {
    const own = codes.filter(code => !isParamCode(code))
    const [first, ...others] = own.length > 0 ? own : codes
    if (!first || others.length === 0 || !('id' in first)) return first
    const places = placesOf([first, ...others])
    const ids = places.map(codeId).sort()
    const list = places.flatMap(one => ('id' in one ? [one.fragment] : []))
    const fragment = sql`coalesce(${sql.join(list, ', ')})`
    const isAround = places.every(one => 'id' in one && one.isAround)
    return { ...first, id: `any:${ids.join()}`, fragment, places, isAround }
}

/** Each place that these currencies are read from, one time. */
function placesOf(codes: readonly Code[]): Code[] {
    const all = codes.flatMap(code => ('id' in code && code.places) || [code])
    return [...new Map(all.map(code => [codeId(code), code])).values()]
}

/** True where two of these currencies are known and not the same. */
function isApart(codes: readonly Code[], facts: Facts): Expression {
    const list = sql.join(
        placesOf(codes).map(code => codeSql(code, facts)),
        ', '
    )
    return sql`(SELECT count(DISTINCT value) > 1 FROM json_each(json_array(${list})))`
}

/** A figure of amounts in two currencies has no value. */
function figure(op: string, args: readonly SqlValue[], result: SqlValue, facts: Facts): SqlValue {
    const codes = codesOf(args)
    const isAmount = result.type === 'money'
    const code = isAmount ? sharedCode(codes) : undefined
    const mustAgree = isAmount || op === 'div' || codes.some(isParamCode)
    if (codes.length < 2 || !mustAgree) return { ...result, code }
    return { ...result, code, isMixed: isApart(codes, facts) }
}

/** What a value is where a value that it reads is blank for its currencies. */
function withMarks(value: SqlValue, args: readonly SqlValue[]): SqlValue {
    const isMixed = anyOf(args.map(arg => arg.isMixed))
    const isUnknown = anyOf(args.map(arg => arg.isUnknown))
    if (value.type !== 'bool') {
        const all = anyOf([value.isMixed, isMixed, isUnknown])
        return all ? { ...value, isMixed: all } : value
    }
    if (!isMixed) return isUnknown ? { ...value, isUnknown } : value
    return {
        ...value,
        fragment: sql`(CASE WHEN ${isMixed} THEN NULL ELSE ${value.fragment} END)`,
        isUnknown: anyOf([isUnknown, isMixed]),
        // A bound would leave out a row whose condition is unknown
        bounds: undefined,
    }
}

/** Amounts in two known currencies are never equal, and none is less than the other. */
function compared(op: string, args: readonly SqlValue[], result: SqlValue, facts: Facts): SqlValue {
    const found = codesOf(args)
    // The source tells its currency only when there is another one to compare
    if (found.length < 2) return result
    const codes = found.map(code => codeSql(code, facts))
    const [first, ...others] = codes
    const known = sql.join(
        codes.map(code => sql`${code} IS NOT NULL`),
        ' AND '
    )
    const isOne = sql.join(
        others.map(code => sql`${first} IS ${code}`),
        ' AND '
    )
    const apart = op === 'ne' ? 1 : 0
    return {
        ...result,
        fragment: sql`(CASE WHEN ${known} AND NOT (${isOne}) THEN ${apart} ELSE ${result.fragment} END)`,
    }
}

/** `value` has the type that `applyOperator` found. */
export function operatorSql(
    value: Value,
    call: Call<SqlValue>,
    { facts, isFilter, isIdText }: OperatorPlace
): SqlValue {
    const { op, args } = call
    const compile = OPERATORS.get(op)
    if (!compile) throw new Error(`the engine has no operator ${op}`)
    if (isFilter && COMPARISONS.has(op) && args.some(arg => arg.isUnset)) return UNSET_CONDITION
    const { type, isShownText } = value
    const compiled = compile(args, facts, { ...call, type, isShownText, isIdText })
    if (compiled.isUnset) return compiled
    const result = { ...compiled, ...value }
    const guarded = COMPARISONS.has(op)
        ? compared(op, args, result, facts)
        : figure(op, args, result, facts)
    return withMarks(guarded, args)
}
