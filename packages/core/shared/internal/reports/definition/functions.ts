import { combine } from './currency'
import type { ResultType } from './plan'
import { Refused } from './problems'
import type { SpecNode } from './schema'
import {
    commonType,
    hasOrder,
    isComparable,
    isCondition,
    isDay,
    isNumeric,
    resultOptions,
    sumType,
    type Value,
} from './values'

// The operators of a formula: how many values each one takes, their types, and the type of the result.

export const MOST_SCALE = 6

interface Call {
    op: string
    node: SpecNode
    args: readonly Value[]
    at: string
}

export function scaleOf(node: SpecNode, at: string): number {
    const { scale } = node
    if (scale !== undefined && scale >= 0 && scale <= MOST_SCALE) return scale
    throw new Refused(`${at}.scale`, `${node.op} needs a scale from 0 to ${MOST_SCALE}`)
}

type Values<Count extends number> = Count extends 1
    ? [Value]
    : Count extends 2
      ? [Value, Value]
      : [Value, Value, Value]

const has = <Count extends 1 | 2 | 3>(
    args: readonly Value[],
    count: Count
): args is Readonly<Values<Count>> => args.length === count

function exactly<Count extends 1 | 2 | 3>({ op, args, at }: Call, count: Count) {
    if (has(args, count)) return args
    throw new Refused(at, `${op} takes ${count} value${count === 1 ? '' : 's'}`)
}

function atLeast({ op, args, at }: Call, count: number) {
    if (args.length >= count) return args
    throw new Refused(at, `${op} takes at least ${count} value${count === 1 ? '' : 's'}`)
}

function needNumbers({ op, args, at }: Call) {
    const wrong = args.findIndex(arg => !isNumeric(arg.type))
    if (wrong >= 0) throw new Refused(`${at}.args.${wrong}`, `${op} needs numbers`)
}

/** A type as a message says it. */
const nameOf = (type: ResultType) => (type === '' ? 'nothing' : type)

function sum(call: Call): Value {
    atLeast(call, 2)
    needNumbers(call)
    return { type: sumType(call.args) }
}

function subtract(call: Call): Value {
    exactly(call, 2)
    return sum(call)
}

function isEmpty(call: Call): Value {
    exactly(call, 1)
    return { type: 'bool' }
}

const coalesce = (call: Call) => oneOf(atLeast(call, 1), call, 'coalesce takes values of one kind')

function multiply(call: Call): Value {
    atLeast(call, 2)
    needNumbers(call)
    const amounts = call.args.filter(arg => arg.type === 'money').length
    if (amounts > 1) throw new Refused(call.at, 'an amount times an amount is not an amount')
    return { type: amounts === 1 ? 'money' : 'number' }
}

function divide(call: Call): Value {
    const [part, whole] = exactly(call, 2)
    needNumbers(call)
    const scale = scaleOf(call.node, call.at)
    if (part.type !== 'money' || whole.type === 'money') return { type: 'number' }
    if (scale === 0) return { type: 'money' }
    throw new Refused(
        `${call.at}.scale`,
        'an amount divided by a number keeps whole cents: use scale 0'
    )
}

function round(call: Call): Value {
    const [{ type }] = exactly(call, 1)
    needNumbers(call)
    scaleOf(call.node, call.at)
    return { type: isCondition(type) ? 'number' : type }
}

function isEqual(call: Call): Value {
    const [a, b] = exactly(call, 2)
    if (isComparable(a.type, b.type)) return { type: 'bool' }
    throw new Refused(
        call.at,
        `${call.op} compares values of one kind, not ${nameOf(a.type)} and ${nameOf(b.type)}`
    )
}

function isBefore(call: Call): Value {
    const [a, b] = exactly(call, 2)
    if (hasOrder(a.type, b.type)) return { type: 'bool' }
    throw new Refused(
        call.at,
        `${call.op} compares numbers, dates or text, not ${nameOf(a.type)} and ${nameOf(b.type)}`
    )
}

function between({ args, at }: Call): Value {
    const range = args.findIndex(arg => arg.form === 'range')
    if (range >= 0 && (args.length !== 2 || range !== 1)) {
        throw new Refused(
            `${at}.args.${range}`,
            'a date range param is the second of two between values'
        )
    }
    const [value, low, high] = args
    if (value && range === 1) {
        if (isDay(value.type)) return { type: 'bool' }
        throw new Refused(`${at}.args.0`, 'a date range holds dates')
    }
    if (value && low && high && args.length === 3) {
        if (hasOrder(value.type, low.type) && hasOrder(value.type, high.type))
            return { type: 'bool' }
        throw new Refused(at, 'between compares numbers, dates or text')
    }
    throw new Refused(
        at,
        'between takes a value and a date range param, or a value, a low and a high'
    )
}

function isIn(call: Call): Value {
    const [, list] = exactly(call, 2)
    if (list.form !== 'list') throw new Refused(`${call.at}.args.1`, 'in needs a list')
    return { type: 'bool' }
}

function junction(call: Call): Value {
    const args = atLeast(call, 2)
    const wrong = args.findIndex(arg => !isCondition(arg.type))
    if (wrong >= 0) throw new Refused(`${call.at}.args.${wrong}`, `${call.op} needs conditions`)
    return { type: 'bool' }
}

function not(call: Call): Value {
    const [condition] = exactly(call, 1)
    if (condition.type !== 'bool') throw new Refused(`${call.at}.args.0`, 'not needs a condition')
    return { type: 'bool' }
}

const textOf =
    (count: 1 | 'any') =>
    (call: Call): Value => {
        if (count === 'any') atLeast(call, 1)
        else exactly(call, count)
        return { type: 'text' }
    }

function searchText(call: Call): Value {
    exactly(call, 2)
    return { type: 'bool' }
}

const partOfDay =
    (type: 'number' | 'date') =>
    (call: Call): Value => {
        const [day] = exactly(call, 1)
        if (!isDay(day.type)) throw new Refused(`${call.at}.args.0`, `${call.op} needs a date`)
        return { type }
    }

function addToDay(call: Call): Value {
    const [day, count] = exactly(call, 2)
    if (isDay(day.type) && isNumeric(count.type)) return { type: 'date' }
    throw new Refused(call.at, `${call.op} needs a date and a number`)
}

function diffDays(call: Call): Value {
    const [from, to] = exactly(call, 2)
    if (isDay(from.type) && isDay(to.type)) return { type: 'number' }
    throw new Refused(call.at, 'diffDays needs two dates')
}

/** One of `results`: they have one type, and link to one source. */
function oneOf(results: readonly Value[], { op, at }: Call, message: string): Value {
    const type = commonType(results)
    if (type === null) throw new Refused(at, message)
    const targets = results.flatMap(result => result.target ?? [])
    if (targets.some(target => target.key !== targets[0]?.key)) {
        throw new Refused(at, `the results of ${op} link to different sources`)
    }
    const options = resultOptions(results)
    const target = targets[0]
    if (options === 'mixed') return { type: 'text', target, isShownText: true }
    return { type, target, ...options }
}

function choose(call: Call): Value {
    const [condition, yes, no] = exactly(call, 3)
    if (condition.type !== 'bool') {
        throw new Refused(`${call.at}.args.0`, 'if needs a condition first')
    }
    return oneOf([yes, no], call, 'both results of if are of one kind')
}

function chooseCase(call: Call): Value {
    const args = atLeast(call, 2)
    // Pairs of a condition and a result, and a result for no condition at the end
    const isResult = (i: number) => i % 2 === 1 || i === args.length - 1
    const wrong = args.findIndex((arg, i) => !isResult(i) && arg.type !== 'bool')
    if (wrong >= 0) {
        throw new Refused(`${call.at}.args.${wrong}`, 'case takes condition and result pairs')
    }
    const results = args.filter((_, i) => isResult(i))
    return oneOf(results, call, 'every result of case is of one kind')
}

const FUNCTIONS: ReadonlyMap<string, (call: Call) => Value> = new Map<
    string,
    (call: Call) => Value
>([
    ['add', sum],
    ['sub', subtract],
    ['min', sum],
    ['max', sum],
    ['mul', multiply],
    ['div', divide],
    ['round', round],
    ['eq', isEqual],
    ['ne', isEqual],
    ['lt', isBefore],
    ['lte', isBefore],
    ['gt', isBefore],
    ['gte', isBefore],
    ['between', between],
    ['in', isIn],
    ['and', junction],
    ['or', junction],
    ['not', not],
    ['concat', textOf('any')],
    ['upper', textOf(1)],
    ['lower', textOf(1)],
    ['natural', textOf(1)],
    ['contains', searchText],
    ['startsWith', searchText],
    ['year', partOfDay('number')],
    ['quarter', partOfDay('number')],
    ['month', partOfDay('number')],
    ['fiscalYear', partOfDay('number')],
    ['fiscalPeriod', partOfDay('number')],
    ['startOfMonth', partOfDay('date')],
    ['addDays', addToDay],
    ['addMonths', addToDay],
    ['diffDays', diffDays],
    ['if', choose],
    ['case', chooseCase],
    ['coalesce', coalesce],
    ['isEmpty', isEmpty],
])

/** Checks the values of an operator, and gives its result. */
export function applyOperator(call: Call): Value {
    const { op, args, at } = call
    const check = FUNCTIONS.get(op)
    if (!check) throw new Refused(at, `unknown operator "${op}"`)
    const loose = args.findIndex(
        ({ form }) => (form === 'range' && op !== 'between') || (form === 'list' && op !== 'in')
    )
    if (loose >= 0) {
        throw new Refused(`${at}.args.${loose}`, 'a range or a list fits only between or in')
    }
    const result = check(call)
    const isRunning = args.some(arg => arg.isRunning)
    if (result.type !== 'money') return { ...result, isRunning }
    return {
        ...result,
        isRunning,
        currency: combine(
            args.map(arg => arg.currency),
            at
        ),
    }
}
