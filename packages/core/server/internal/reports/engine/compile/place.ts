import {
    type ColumnBound,
    isTextField,
    type StoredField,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    type Condition,
    type LookupValue,
    lookupValue,
} from '@tinycld/core/server/internal/reports/engine/compile/lookups'
import {
    equalSides,
    operatorSql,
} from '@tinycld/core/server/internal/reports/engine/compile/operators'
import {
    Names,
    type Parent,
    RowSet,
} from '@tinycld/core/server/internal/reports/engine/compile/rows'
import { Computed } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    anyOf,
    blankFor,
    type Code,
    codeId,
    conditionOf,
    constantValue,
    type SqlValue,
    UNSET_CONDITION,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type Expression,
    type Name,
    nameOf,
    type Source,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { Checker } from '@tinycld/core/shared/internal/reports/definition/checker'
import {
    type Call,
    Context,
    evaluate,
} from '@tinycld/core/shared/internal/reports/definition/context'
import { amountCurrency } from '@tinycld/core/shared/internal/reports/definition/currency'
import { applyOperator } from '@tinycld/core/shared/internal/reports/definition/functions'
import type { RunParam } from '@tinycld/core/shared/internal/reports/definition/params'
import {
    bindLinks,
    bindPath,
    labelFieldOf,
    requireField,
} from '@tinycld/core/shared/internal/reports/definition/paths'
import type { BoundPath, Hop } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecHop, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import { pathValue, type Value } from '@tinycld/core/shared/internal/reports/definition/values'
import { walk } from '@tinycld/core/shared/internal/reports/definition/walk'
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

// The places of a formula, with the SQL of its parts. The classes of `definition/checker` are the same places for the checks:
// `loadSpec` ran them, so a formula here is correct. The types come from the same functions as there.

/** What all places of one statement share: the sets of rows that its formulas ask for. */
export class Scope {
    readonly names = new Names()
    readonly #sets: RowSet[] = []
    /** By its source: the sets that more than one lookup reads. */
    readonly #shared = new Map<string, RowSet[]>()

    constructor(
        readonly checker: Checker,
        readonly tables: ReadonlyMap<string, SourceTable>,
        readonly facts: Facts
    ) {}

    /** One set for lookups when the rows of one of them have those of the others. Each has its own condition on the rows. */
    sharedRows(source: string, bounds: readonly ColumnBound[]): RowSet {
        const sets = this.#shared.get(source) ?? []
        const known = sets.find(set => set.widen(bounds))
        if (known) return known
        const rows = this.addRows(source)
        for (const bound of bounds) rows.bound(bound)
        this.#shared.set(source, [...sets, rows])
        return rows
    }

    /** The rows at the end of a link to more than one record. `hops` are the links to the records that have it. */
    linkedRows(parent: RowSet, hops: readonly Hop[], { link, to }: Hop): RowSet {
        if (!link.backField) throw new Error(`the link ${link.key} has no field back`)
        return this.addRows(to.key, {
            name: parent.name,
            ids: parent.id(hops),
            backField: link.backField,
        })
    }

    /** The rows of another source: all, or those of a parent. */
    addRows(source: string, parent?: Parent): RowSet {
        const rows = new RowSet(this.names, this.tables, source, parent)
        this.#sets.push(rows)
        return rows
    }

    /** Each set behind its barrier, with the values that the formulas read. */
    sources(): Source[] {
        return this.names.write(() => this.#sets.map(set => set.source()))
    }
}

/** The rows of one source, and what is computed on them. */
export class SourceRows extends Scope {
    readonly rows: RowSet
    readonly computed = new Computed(this.names)

    constructor(
        checker: Checker,
        tables: ReadonlyMap<string, SourceTable>,
        facts: Facts,
        source: string
    ) {
        super(checker, tables, facts)
        this.rows = this.addRows(source)
    }
}

/** The amounts here keep their currency for the totals, or only for a comparison. */
export type CurrencyUse = 'key' | 'read'

/** The currency of the amount at the end of a path. */
export function codeOfPath(rows: RowSet, path: BoundPath, place?: string): Code | undefined {
    const { field, source, hops } = path
    const currency = amountCurrency(path, 'read', place)
    if (!currency) return
    if (!field.currency) return { source }
    const holder = requireField(source, field.currency, '')
    const fragment = sql`${rows.field(hops, holder)}`
    return { id: currency.id, field: currency.field, of: source, fragment }
}

/** The value of the field at the end of a path. */
export function readPath(
    rows: RowSet,
    path: BoundPath,
    {
        type,
        before = [],
        addKey,
        place,
    }: {
        type?: Value
        before?: readonly Hop[]
        addKey?: (code: Code) => void
        /** Which rows the path starts at, when they are not those of the report. */
        place?: string
    } = {}
): SqlValue {
    const hops = [...before, ...path.hops]
    const { field, target } = path
    const currency = amountCurrency({ ...path, hops }, 'read', place)
    const value: Value = type ?? pathValue(path, currency)
    const [first] = hops
    const isIdOfLink = field.key === 'id' && hops.length === 1 && first?.link.field
    const stored =
        hops.length === 0
            ? { key: field.key, isLink: false, field }
            : isIdOfLink
              ? { key: first?.link.field ?? '', isLink: true, field }
              : undefined
    const code = codeOfPath(rows, { ...path, hops }, place)
    if (code) addKey?.(code)
    const label = target && {
        label: (chosen?: string): SqlValue => {
            const shown = labelFieldOf(target, chosen)
            if (!shown) {
                const id = rows.id(hops)
                return {
                    type: 'text',
                    fragment: sql`(CASE WHEN ${id} IS NOT NULL THEN ${target.label} END)`,
                }
            }
            const read = { hops: [...hops], field: shown, source: target, endsAtLink: false }
            return readPath(rows, read, { place })
        },
    }
    return { ...value, fragment: sql`${rows.field(hops, field)}`, stored, code, ...label }
}

export function paramSql(
    value: Value,
    param: RunParam | undefined,
    id: string,
    facts: Facts
): SqlValue {
    if (!param || 'unset' in param) {
        return { ...value, fragment: sql`NULL`, constant: null, isUnset: true }
    }
    if ('day' in param) return constantValue(value, param.day)
    if ('text' in param) return constantValue(value, param.text)
    if ('number' in param) return constantValue(value, param.number)
    if ('cents' in param) {
        const { cents, currency } = param
        const code = currency
            ? { id: `param:${currency}`, fragment: sql`${currency}`, isParam: true }
            : undefined
        return { ...constantValue(value, cents), code }
    }
    if ('list' in param) {
        const list = param.groups.length > 0 ? facts.pickedValues(id) : param.list
        return { ...value, fragment: sql`NULL`, list }
    }
    return { ...value, fragment: sql`NULL`, range: { from: param.from, to: param.to } }
}

export abstract class SqlPlace extends Context<SqlValue> {
    readonly isGrouped: boolean = false
    /** The formula chooses rows. A condition on a param with no value then keeps each row; elsewhere the param is blank. */
    readonly isFilter: boolean = false
    /** A text has the id of a record, not its label. */
    readonly isIdText: boolean = false

    constructor(readonly scope: Scope) {
        super()
    }

    get checker(): Checker {
        return this.scope.checker
    }

    get facts(): Facts {
        return this.scope.facts
    }

    /** The steps of the rows here. Without them, a lookup is one subquery in the formula. */
    get computed(): Computed | undefined {
        return undefined
    }

    /**
     * Tells the reader when `mark` is true for a row: a condition at this place of the definition reads an amount that is
     * blank for its currencies. It is false when the place cannot tell it.
     */
    probe(_at: string, _mark: Expression): boolean {
        return false
    }

    /** Two lookups with one text have one value here, when their keys are the same too. */
    lookupKey(_node: SpecNode): string {
        return ''
    }

    param(id: string, at: string): SqlValue {
        return paramSql(this.checker.param(id, at), this.facts.params.get(id), id, this.facts)
    }

    literal(value: Value, given: unknown): SqlValue {
        if (Array.isArray(given)) return { ...value, fragment: sql`NULL`, list: given }
        if (given === null || ['string', 'number', 'boolean'].includes(typeof given)) {
            return constantValue(value, given as string | number | boolean | null)
        }
        throw new Error('the check of the definition takes no such value')
    }

    /** The end of a range that is open or has no value is blank: a condition on it is unknown, and it still counts. */
    bound(value: Value, { range }: SqlValue, bound: 'from' | 'to'): SqlValue {
        return constantValue(value, range?.[bound] || null)
    }

    operator(value: Value, call: Call<SqlValue>): SqlValue {
        return operatorSql(value, call, this)
    }

    lookup(node: SpecNode, at: string): SqlValue {
        return lookUp(this, node, at)
    }

    aggregate(op: Aggregate, _arg: SpecNode, _scale: number, _at: string): SqlValue {
        throw new Error(`the place has no total ${op}`)
    }

    running(op: string, _arg: SpecNode, _at: string, _scale: number): SqlValue {
        throw new Error(`the place has no value ${op}`)
    }
}

/** A formula with one value for the whole run. */
export class RunPlace extends SqlPlace {
    override readonly isGrouped = true

    column(): SqlValue {
        throw new Error('a value of the run reads no column')
    }

    path(): SqlValue {
        throw new Error('a value of the run reads no path')
    }
}

/** The rows of a set, or the records at the end of links from them. */
export class RowPlace extends SqlPlace {
    constructor(
        override readonly scope: SourceRows,
        readonly rows: RowSet,
        readonly source: SourceDefinition,
        override readonly isFilter: boolean,
        /** The links from the rows to the records. */
        readonly hops: readonly Hop[] = []
    ) {
        super(scope)
    }

    override get computed(): Computed | undefined {
        const { scope, rows, hops } = this
        return rows === scope.rows && hops.length === 0 ? scope.computed : undefined
    }

    column(id: string, _at: string): SqlValue {
        throw new Error(`the rows here have no column ${id}`)
    }

    path(path: readonly SpecHop[], at: string): SqlValue {
        const bound = bindPath(this.checker.plan, this.source, path, at)
        return readPath(this.rows, bound, { before: this.hops })
    }

    override exists(node: SpecNode, at: string): SqlValue {
        return existsSql(this, node, at, (rows, end, hops) => {
            return new RowPlace(this.scope, rows, end, true, hops)
        })
    }
}

/** A place that reads the records at the end of links from the rows of a set. */
interface LinkedPlace {
    readonly scope: Scope
    readonly rows: RowSet
    readonly source: SourceDefinition
    readonly hops: readonly Hop[]
}

/** `placeOf` makes the place of the `where`, on the linked records. */
function existsSql(
    { scope, rows: from, source, hops: before }: LinkedPlace,
    { op, link, where }: SpecNode,
    at: string,
    placeOf: (rows: RowSet, end: SourceDefinition, hops: readonly Hop[]) => SqlPlace
): SqlValue {
    const { hops: own, end } = bindLinks(scope.checker.plan, source, link ?? [], at)
    const found = findLinked(scope, from, [...before, ...own], (rows, hops) => {
        const isThere = sql`${rows.id(hops)} IS NOT NULL`
        if (!where) return { test: sql`(${isThere})` }
        const condition = evaluate(placeOf(rows, end, hops), where, `${at}.where`)
        if (condition.isUnset) return
        const blank = blankFor(condition)
        return {
            test: sql`(${isThere} AND coalesce(${condition.fragment}, 0))`,
            isOpen: blank && sql`(${isThere} AND ${blank})`,
        }
    })
    if (!found) return UNSET_CONDITION
    const { test, isOpen } = found
    if (!isOpen) return conditionOf(op === 'exists' ? test : sql`(NOT ${test})`)
    // Unknown for `exists` and for `notExists`, when no other record decides
    const [yes, no] = op === 'exists' ? [1, 0] : [0, 1]
    const fragment = sql`(CASE WHEN ${test} THEN ${yes} WHEN ${isOpen} THEN NULL ELSE ${no} END)`
    return { ...conditionOf(fragment), isUnknown: sql`(${isOpen} AND NOT ${test})` }
}

/** `test` is true or false, never null. `isOpen`: a record whose condition its currencies leave open is there. */
interface Found {
    readonly test: Expression
    readonly isOpen?: Expression
}

/** `testOf` gives the test of the records at the end, by the links after the last one to more than one record. */
function findLinked(
    scope: Scope,
    rows: RowSet,
    hops: readonly Hop[],
    testOf: (rows: RowSet, hops: readonly Hop[]) => Found | undefined
): Found | undefined {
    const many = hops.findIndex(hop => hop.link.cardinality === 'toMany')
    const toMany = hops[many]
    if (!toMany) return testOf(rows, hops)
    const parents = hops.slice(0, many)
    const linked = scope.linkedRows(rows, parents, toMany)
    const inner = findLinked(scope, linked, hops.slice(many + 1), testOf)
    if (!inner) return
    const isLinked = (part: Expression) =>
        sql`coalesce(${rows.id(parents)} IN (SELECT ${linked.parentId ?? null} FROM ${linked.name} WHERE ${part}), 0)`
    return { test: isLinked(inner.test), isOpen: inner.isOpen && isLinked(inner.isOpen) }
}

/** Which rows a part of a lookup reads. */
interface Reads {
    own: boolean
    around: boolean
}

/** The rows that a lookup reads, or the records at the end of links from them. */
class LookupPlace extends SqlPlace {
    override readonly isGrouped: boolean
    override readonly isIdText: boolean

    constructor(
        /** The place that has the lookup. */
        readonly around: SqlPlace,
        readonly rows: RowSet,
        readonly source: SourceDefinition,
        override readonly isFilter: boolean,
        readonly reads: Reads,
        readonly hops: readonly Hop[] = []
    ) {
        super(around.scope)
        this.isGrouped = around.isGrouped
        this.isIdText = around.isIdText
    }

    /** The place of the report around all lookups. */
    get row(): SqlPlace {
        return this.around instanceof LookupPlace ? this.around.row : this.around
    }

    override probe(at: string, mark: Expression): boolean {
        return this.row.probe(at, mark)
    }

    #around(read: (place: SqlPlace) => SqlValue): SqlValue {
        this.reads.around = true
        // An index is on a field of the rows of the place itself
        const { code, ...value } = read(this.row)
        return {
            ...value,
            code: code && 'id' in code ? { ...code, isAround: true } : code,
            stored: undefined,
            fiscalYearOf: undefined,
            bounds: undefined,
        }
    }

    column(id: string, at: string): SqlValue {
        return this.#around(place => place.column(id, at))
    }

    path(path: readonly SpecHop[], at: string): SqlValue {
        this.reads.own = true
        const bound = bindPath(this.checker.plan, this.source, path, at)
        return readPath(this.rows, bound, {
            before: this.hops,
            place: `lookup ${this.source.key}`,
        })
    }

    override outer(path: readonly SpecHop[], at: string): SqlValue {
        return this.#around(place => place.path(path, `${at}.outer`))
    }

    override record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        return this.#around(place => place.record(group, path, at))
    }

    override subtotal(id: string, at: string): SqlValue {
        return this.#around(place => place.subtotal(id, at))
    }

    /** A lookup inside a lookup reads its own rows and those of the report, never the rows between them. */
    override lookup(node: SpecNode, at: string): SqlValue {
        return this.#around(place => place.lookup(node, at))
    }

    override exists(node: SpecNode, at: string): SqlValue {
        this.reads.own = true
        return existsSql(this, node, at, (rows, end, hops) => {
            return new LookupPlace(this.around, rows, end, true, this.reads, hops)
        })
    }
}

/** The `where` of a lookup, as conditions that are all true. */
class LookupWhere {
    readonly conditions: Condition[] = []
    /** What the conditions say of the stored fields of the rows. */
    readonly bounds: ColumnBound[] = []

    constructor(
        readonly around: SqlPlace,
        readonly rows: RowSet,
        readonly source: SourceDefinition
    ) {}

    #place(reads: Reads) {
        return new LookupPlace(this.around, this.rows, this.source, true, reads)
    }

    add(node: SpecNode, at: string) {
        const { op, args = [] } = node
        if (op === 'and') {
            for (const [i, arg] of args.entries()) this.add(arg, `${at}.args.${i}`)
            return
        }
        if (op === 'eq') {
            this.#addEqual(node, at)
            return
        }
        const reads: Reads = { own: false, around: false }
        const value = evaluate<SqlValue>(this.#place(reads), node, at)
        this.#push(value, reads.around)
    }

    #push(value: SqlValue, readsAround: boolean, key?: Condition['key']) {
        if (value.isUnset) return
        this.conditions.push({ value, readsAround, key })
        this.bounds.push(...(value.bounds ?? []))
    }

    #addEqual(node: SpecNode, at: string) {
        const { computed, facts } = this.around
        const sides = (node.args ?? []).map((arg, i) => {
            const reads: Reads = { own: false, around: false }
            const make = () => evaluate<SqlValue>(this.#place(reads), arg, `${at}.args.${i}`)
            const { value, level } = computed?.track(make) ?? { value: make(), level: 0 }
            return { value, level, reads }
        })
        const place = this.#place({ own: false, around: false })
        const call = { op: 'eq', node, args: sides.map(({ value }) => value), at }
        const value = place.operator(applyOperator(call), call)
        if (value.isUnset) return
        const readsAround = sides.some(({ reads }) => reads.around)
        const own = sides.find(({ reads }) => reads.own && !reads.around)
        const other = sides.find(({ reads }) => reads.around && !reads.own)
        const codes = new Set(sides.flatMap(({ value: { code } }) => (code ? [codeId(code)] : [])))
        // Two currencies need more than the test that the values are equal
        const isKey = own && other && codes.size < 2 && !value.isUnknown
        if (!isKey) {
            this.#push(value, readsAround)
            return
        }
        const [left, right] = equalSides(own.value, other.value, facts)
        this.#push(value, readsAround, { own: left, other: right })
        this.#bindTo(nameOf(left), own.value.stored, nameOf(right), other.level)
    }

    /** Reads only the rows with a value that the rows around have, when these are computed before. */
    #bindTo(
        own: Name | undefined,
        stored: StoredField | undefined,
        ids: Name | undefined,
        level: number
    ) {
        if (!own || !stored || !ids || !isTextField(stored)) return
        const name = this.around.computed?.setOf(ids, level)
        if (name) this.rows.within(stored, own, { name, ids })
    }
}

// The parts of a lookup that read other rows than its own
const AROUND = ['lookup', 'exists', 'notExists']

/** A sum or a count over rows that do not depend on the row around. */
function isOneTotal({ plan }: Checker, node: SpecNode, read: SpecNode): boolean {
    if (node.pick !== 'sum' && node.pick !== 'count') return false
    let isOwn = true
    const visit = ({ op = '', outer, record, col, subtotal }: SpecNode) => {
        if (outer || record || col || subtotal || AROUND.includes(op)) isOwn = false
    }
    for (const part of [read, node.where]) if (part) walk(part, '', plan.lookups, visit)
    return isOwn
}

/** The value of a lookup for the rows of its place. */
function lookUp(around: SqlPlace, node: SpecNode, at: string): SqlValue {
    const { scope, computed, isIdText } = around
    const { checker } = scope
    const id = checker.lookupCurrencyId(node)
    const make = (): LookupValue => {
        const source = checker.plan.sources.get(node.source ?? '')
        const read = checker.plan.lookups.get(node)
        if (!source || !read) throw new Error('a lookup has a source and a value')
        const whereOn = (rows: RowSet) => {
            const where = new LookupWhere(around, rows, source)
            if (node.where) where.add(node.where, `${at}.where`)
            return where
        }
        const isShared = computed !== undefined && isOneTotal(checker, node, read)
        const rows = isShared
            ? // The bounds choose the set, and the set gives the names of the condition: the first set here is only for the bounds
              scope.sharedRows(
                  source.key,
                  whereOn(new RowSet(scope.names, scope.tables, source.key)).bounds
              )
            : scope.addRows(source.key)
        // The rows of a set have one column or more
        rows.id([])
        const reads: Reads = { own: false, around: false }
        const place = new LookupPlace(around, rows, source, false, reads)
        const value = evaluate<SqlValue>(place, read, `${at}.value`)
        const { conditions, bounds } = whereOn(rows)
        if (!isShared) for (const bound of bounds) rows.bound(bound)
        const valueReadsAround = reads.around
        const parts = { id, names: scope.names, rows, isShared, pick: node.pick, value, conditions }
        const found = lookupValue({ ...parts, valueReadsAround }, computed)
        const isRunning = [value, ...conditions.map(one => one.value)].some(one => one.isRunning)
        return { ...found, value: { ...found.value, isRunning } }
    }
    const key = `${id}:${isIdText}:${around.lookupKey(node)}`
    const { value, isUnknown } = computed?.keep(key, make) ?? make()
    if (!isUnknown || around.probe(`${at}.where`, isUnknown) || node.pick === 'count') return value
    // No place tells that the `where` was unknown, so the lookup has no value there
    return withBlank({ ...value, isMixed: anyOf([value.isMixed, isUnknown]) })
}
