import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import { applyOperator, scaleOf } from './functions'
import { WRITE_IN } from './plan'
import { Refused } from './problems'
import type { SpecHop, SpecNode } from './schema'
import type { Value } from './values'

/**
 * What the parts of a formula mean in one place of the definition: a row, a group row, a filter, a lookup, a heading or a
 * computed row. A part that has no meaning in a place throws.
 */
export abstract class Context {
    /** The figures here are of a group or of the whole report, not of one row. */
    abstract readonly isGrouped: boolean
    abstract column(id: string, at: string): Value
    abstract path(path: readonly SpecHop[], at: string): Value
    abstract param(id: string, at: string): Value
    abstract lookup(node: SpecNode, at: string): Value
    abstract aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): Value
    abstract running(op: string, arg: SpecNode, at: string): Value

    subtotal(_id: string, at: string): Value {
        throw new Refused(at, 'only a computed layout row reads a subtotal')
    }

    exists(node: SpecNode, at: string): Value {
        throw new Refused(at, `${node.op} belongs in the filter`)
    }

    outer(_path: readonly SpecHop[], at: string): Value {
        throw new Refused(at, "outer reads the report's row: use it inside a lookup")
    }

    record(_group: string, _path: readonly SpecHop[], at: string): Value {
        throw new Refused(
            at,
            "a record field is read on a group's rows, the rows below them, a sort, a label or a having"
        )
    }

    groupKey(_group: string, at: string): Value {
        throw new Refused(at, 'groupKey is read only in a drill value')
    }

    pivotBound(at: string): Value {
        throw new Refused(at, "pivotBound is read only in a drill's pivotCells")
    }
}

const AGGREGATE_OPS: ReadonlySet<string> = new Set(['sum', 'count', 'countDistinct', 'avg'])
const RUNNING_OPS: ReadonlySet<string> = new Set([
    'runningSum',
    'percentOfParent',
    'percentOfTotal',
    'percentOfSection',
])

/** `min` and `max` of one value total the rows. With more values they compare them. */
const isAggregateOp = (op: string, count: number): op is Aggregate =>
    AGGREGATE_OPS.has(op) || ((op === 'min' || op === 'max') && count === 1)

export const isAggregate = ({ op = '', args = [] }: SpecNode) => isAggregateOp(op, args.length)

/** The node reads the rows that the report shows, in their order. */
export const isRunning = ({ op = '' }: SpecNode) => RUNNING_OPS.has(op)

export const NODE_KINDS =
    'a formula node is one of op, col, path, outer, param, value, subtotal, record, groupKey or pivotBound'

/** How many kinds of node this is: 1 for a correct one. */
export function countKinds(node: SpecNode): number {
    return [
        node.op,
        node.col,
        node.path && !node.record,
        node.outer,
        node.param,
        node.value !== undefined,
        node.subtotal && !node.op,
        node.record,
        node.groupKey,
        node.pivotBound,
    ].filter(Boolean).length
}

function literal(value: unknown, at: string): Value {
    if (value === null) return { type: '' }
    if (typeof value === 'boolean') return { type: 'bool' }
    if (typeof value === 'number') return { type: 'number' }
    if (typeof value === 'string') return { type: 'text', literal: value }
    if (!Array.isArray(value)) {
        throw new Refused(at, 'a value is text, a number, true, false, null or a list')
    }
    const items: unknown[] = value
    if (!items.every(item => typeof item === 'string' || typeof item === 'number')) {
        throw new Refused(at, 'a value list holds text or numbers')
    }
    const last = items.at(-1)
    if (last === undefined) return { type: '', form: 'list' }
    return { type: typeof last === 'string' ? 'text' : 'number', form: 'list' }
}

function oneArgument({ op, args = [] }: SpecNode, at: string): SpecNode {
    const [arg] = args
    if (arg && args.length === 1) return arg
    throw new Refused(at, `${op} takes one value`)
}

function paramValue(context: Context, id: string, bound: SpecNode['bound'], at: string): Value {
    const value = context.param(id, at)
    if (!bound) return value
    if (value.form === 'range') return { type: 'date' }
    throw new Refused(at, "bound reads a date range's start or end")
}

function checkParts(node: SpecNode, at: string) {
    const { op } = node
    if (node.source || node.pick) {
        throw new Refused(at, 'only lookup takes a source and a pick')
    }
    if (node.bound && !node.param) throw new Refused(at, 'bound goes with a param')
    if (node.subtotal && op && op !== 'percentOfSection') {
        throw new Refused(at, 'only percentOfSection takes a subtotal beside its op')
    }
    if (countKinds(node) !== 1) throw new Refused(at, NODE_KINDS)
    if (op && op !== 'exists' && op !== 'notExists' && (node.link || node.where)) {
        throw new Refused(at, 'only exists and notExists take a link and a where')
    }
}

/** Checks a formula in its place, and gives the type of its value. */
export function evaluate(context: Context, node: SpecNode, at: string): Value {
    if (node === WRITE_IN) return { type: 'number' }
    if (node.op === 'lookup') return context.lookup(node, at)
    checkParts(node, at)
    if (node.groupKey) return context.groupKey(node.groupKey, at)
    if (node.pivotBound) return context.pivotBound(at)
    if (node.record) return context.record(node.record, node.path ?? [], at)
    if (node.col) return context.column(node.col, at)
    if (node.outer) return context.outer(node.outer, at)
    if (node.path) return context.path(node.path, `${at}.path`)
    if (node.param) return paramValue(context, node.param, node.bound, at)
    if (node.value !== undefined) return literal(node.value, at)
    const { op, args = [] } = node
    if (!op) return context.subtotal(node.subtotal ?? '', at)
    if (op === 'exists' || op === 'notExists') return context.exists(node, at)
    if (isAggregateOp(op, args.length)) {
        const arg = oneArgument(node, at)
        return context.aggregate(op, arg, op === 'avg' ? scaleOf(node, at) : 0, at)
    }
    if (RUNNING_OPS.has(op)) {
        const arg = oneArgument(node, at)
        if (op !== 'runningSum') scaleOf(node, at)
        return { ...context.running(op, arg, at), isRunning: true }
    }
    const values = args.map((arg, i) => evaluate(context, arg, `${at}.args.${i}`))
    return applyOperator({ op, node, args: values, at })
}
