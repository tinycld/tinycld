import {
    type ColumnBound,
    dayBound,
    textBound,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { shownText } from '@tinycld/core/server/internal/reports/engine/compile/shown'
import {
    type Code,
    codeId,
    conditionOf,
    NotBuilt,
    type SqlValue,
    UNSET_CONDITION,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import { dayOfInstant } from '@tinycld/core/server/internal/reports/engine/sql/days'
import { type Expression, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    add,
    multiply,
    round,
    subtract,
} from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { foldText, listRows } from '@tinycld/core/server/internal/reports/engine/sql/text'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type { Call } from '@tinycld/core/shared/internal/reports/definition/context'
import type { Value } from '@tinycld/core/shared/internal/reports/definition/values'
import { dayBounds } from '@tinycld/core/shared/internal/reports/zone'

// The SQL of the operators. `applyOperator` checked the values and found the type before.

type Comparison = 'lt' | 'lte' | 'gt' | 'gte'

type Compile = (args: readonly SqlValue[], facts: Facts, call: Call<SqlValue>) => SqlValue

/** `applyOperator` counted the values. */
function at(args: readonly SqlValue[], index: number): SqlValue {
    const arg = args[index]
    if (arg) return arg
    throw new Error('an operator has too few values')
}

/** The day of a value that is the same for each row. */
const dayOf = ({ constant }: SqlValue) =>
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
    const day = dayOf(other)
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

function boundsOf(a: SqlValue, op: Comparison, b: SqlValue, facts: Facts): ColumnBound[] {
    if (b.stored && !a.stored) return boundsOf(b, MIRRORED[op], a, facts)
    const day = dayOf(b)
    if (day === undefined) return []
    return dayBound(a.stored, op === 'lt' || op === 'lte' ? { to: day } : { from: day }, facts.zone)
}

const isBefore =
    (op: Comparison): Compile =>
    ([a, b], facts) => {
        if (!a || !b) throw new Error('a comparison has two values')
        return { ...conditionOf(compare(a, op, b, facts)), bounds: boundsOf(a, op, b, facts) }
    }

function equal(a: SqlValue, b: SqlValue, facts: Facts): Expression {
    if (!isInstant(a) && isInstant(b)) return equal(b, a, facts)
    if (!isInstant(a) || isInstant(b) || b.type === '') return sql`(${a.fragment} IS ${b.fragment})`
    const exact = instantOf(b)
    if (exact !== undefined) return sql`(${a.fragment} IS ${exact})`
    return sql`(${dayOfInstant(a.fragment, facts.zone)} IS ${b.fragment})`
}

const isEqual: Compile = (args, facts) => {
    const [a, b] = [at(args, 0), at(args, 1)]
    const [stored, other] = a.stored ? [a, b] : [b, a]
    const day = dayOf(other)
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

const between: Compile = (args, facts) => {
    const [value, low, high] = args
    if (!value || !low) throw new Error('between has two or three values')
    if (low.range) {
        const { from, to } = low.range
        // All dates: a row with no day too
        if (!from) return conditionOf(sql`1`)
        const [first, last] = [dayConstant(from), dayConstant(to)]
        const test = sql`(${compare(value, 'gte', first, facts)} AND ${compare(value, 'lte', last, facts)})`
        return { ...conditionOf(test), bounds: dayBound(value.stored, { from, to }, facts.zone) }
    }
    // A date range param with no value
    if (!high) return conditionOf(sql`NULL`)
    const test = sql`(${compare(value, 'gte', low, facts)} AND ${compare(value, 'lte', high, facts)})`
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
    return conditionOf(sql`(${value} IS NULL OR ${value} = '')`)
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

const contains: Compile = args => {
    const [text, part] = [foldText(shownText(at(args, 0))), foldText(shownText(at(args, 1)))]
    return conditionOf(sql`(instr(${text}, ${part}) > 0)`)
}

const startsWith: Compile = args => {
    const [text, part] = [foldText(shownText(at(args, 0))), foldText(shownText(at(args, 1)))]
    return conditionOf(sql`(instr(${text}, ${part}) = 1)`)
}

/** Nothing counts as 0. */
const numberOf = ({ fragment: value }: SqlValue) => sql`coalesce(${value}, 0)`

const fold =
    (combine: (a: Expression, b: Expression) => Expression): Compile =>
    (args, _facts, { op }) => {
        const [first, ...others] = args.map(numberOf)
        if (!first) throw new Error(`${op} has two values or more`)
        const codes = codesOf(args)
        if (codes.length > 1) throw new NotBuilt(`${op} of amounts with two currencies`)
        return {
            type: 'number',
            fragment: others.reduce(combine, first),
            code: codes[0],
        }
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
    ['sub', fold(subtract)],
    ['mul', fold(multiply)],
])

const COMPARISONS = new Set(['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'between', 'in', 'isEmpty'])
/** In a filter, each of these keeps every row when a param in it has no value. `isEmpty` asks for that, so it is not here. */
const FILTERS = new Set([...COMPARISONS, 'contains', 'startsWith'])
FILTERS.delete('isEmpty')

function codesOf(args: readonly SqlValue[]): Code[] {
    const byId = new Map(args.flatMap(({ code }) => (code ? [[codeId(code), code] as const] : [])))
    return [...byId.values()]
}

/** The SQL of a currency code: null when there is none. */
export const codeSql = (code: Code, facts: Facts): Expression =>
    'id' in code ? sql`NULLIF(${code.fragment}, '')` : sql`${facts.currencyOf(code.source) || null}`

/** Amounts in two known currencies are never equal, and none is less than the other. */
function guarded(op: string, args: readonly SqlValue[], result: SqlValue, facts: Facts): SqlValue {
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
    facts: Facts,
    isFilter: boolean
): SqlValue {
    const { op, args } = call
    const compile = OPERATORS.get(op)
    if (!compile) throw new NotBuilt(`operator ${op}`)
    if (isFilter && FILTERS.has(op) && args.some(arg => arg.isUnset)) return UNSET_CONDITION
    const result = compile(args, facts, call)
    if (COMPARISONS.has(op)) return guarded(op, args, { ...result, ...value }, facts)
    // A number that is no amount can have a part of a cent
    const isMixed = value.type === 'money' && args.some(({ type }) => type !== 'money' && type)
    return { ...result, ...value, ...(isMixed && { fragment: round(result.fragment, 0) }) }
}
