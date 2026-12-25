import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import {
    CheckContext,
    type Context,
    countKinds,
    evaluate,
    isAggregate,
    isRunning,
    NODE_KINDS,
} from './context'
import { amountCurrency, type Currency } from './currency'
import { bindLinks, bindPath } from './paths'
import { type BoundPath, type ColumnPlan, formulaAt, type Plan } from './plan'
import { Refused } from './problems'
import type { ParamDef, SpecHop, SpecNode } from './schema'
import { linkOf, type SourceDefinition } from './sources'
import {
    aggregateType,
    checkAggregate,
    isNumeric,
    pathValue,
    sumType,
    type Value,
    withCurrency,
} from './values'

// The places of a formula that read rows. Each class says what a part of a formula means there.

/** The columns whose formula is checked now, so one that reads itself is found. */
export type OpenColumns = Set<string>

export function enter<T>(open: OpenColumns, id: string, at: string, check: () => T): T {
    if (open.has(id)) throw new Refused(at, `the formula of "${id}" reads itself`)
    open.add(id)
    try {
        return check()
    } finally {
        open.delete(id)
    }
}

export const conditionAt = (value: Value, at: string, message: string) => {
    if (value.type !== 'bool') throw new Refused(at, message)
}

const unknownColumn = (id: string, at: string) =>
    new Refused(at, `the report has no column "${id}"`, 'unknown_column')

function paramValueOf({ type, multiple }: ParamDef): Value {
    switch (type) {
        case 'date':
        case 'asOf':
            return { type: 'date' }
        case 'dateRange':
            return { type: '', form: 'range' }
        case 'number':
            return { type: 'number' }
        case 'amount':
            return { type: 'money' }
        case 'text':
            return { type: 'text' }
        case 'choice':
            return multiple ? { type: 'text', form: 'list' } : { type: 'text' }
    }
}

/** What all places share for one definition: its columns and params, and the facts that the checks find. */
export class Checker {
    /** The source of the record of each group. A group by a value or by a bucket has none. */
    readonly groupTargets: (SourceDefinition | undefined)[] = []
    /** The currencies of single values that the totals are apart for. */
    readonly #currencyKeys = new Set<string>()
    readonly #currencyProblems = new Map<string, Refused>()
    readonly #lookupIds = new Map<SpecNode, string>()
    /** The id of each lookup by its text. */
    readonly lookupTexts = new Map<string, string>()
    readonly #columnValues = new Map<string, Value | Refused>()

    constructor(readonly plan: Plan) {}

    /** The value of a formula column in one kind of place. Many formulas read one column, so each is checked one time. */
    columnValue(place: 'key' | 'record' | 'row' | 'total', id: string, check: () => Value): Value {
        const key = `${place}:${id}`
        const known = this.#columnValues.get(key)
        if (known instanceof Refused) throw known
        if (known) return known
        try {
            const value = check()
            this.#columnValues.set(key, value)
            return value
        } catch (error) {
            if (error instanceof Refused) this.#columnValues.set(key, error)
            throw error
        }
    }

    columnPlan(id: string, at: string): ColumnPlan {
        const plan = this.plan.byId.get(id)
        if (plan) return plan
        throw unknownColumn(id, at)
    }

    param(id: string, at: string): Value {
        const def = this.plan.spec.params?.find(param => param.id === id)
        if (def) return paramValueOf(def)
        throw new Refused(at, `the report has no param "${id}"`, 'unknown_param')
    }

    groupIndex(id: string): number {
        return this.plan.groups.findIndex(({ group }) => group.id === id)
    }

    /** The path of a field of a group's record. */
    recordPath(group: string, path: readonly SpecHop[], at: string) {
        const index = this.groupIndex(group)
        if (index < 0) {
            throw new Refused(at, `the report has no group "${group}"`, 'unknown_group')
        }
        const target = this.groupTargets[index]
        if (!target) {
            throw new Refused(at, `the group "${group}" is not grouped by a link: it has no record`)
        }
        if (path.length === 0) throw new Refused(at, 'a record leaf names a field of the record')
        return { index, path: bindPath(this.plan, target, path, `${at}.path`) }
    }

    record(group: string, path: readonly SpecHop[], at: string) {
        const found = this.recordPath(group, path, at)
        const currency = amountCurrency(found.path, 'read')
        const own =
            currency?.kind === 'read'
                ? { ...currency, id: recordCurrencyId(group, path) }
                : currency
        return { index: found.index, value: pathValue(found.path, own) }
    }

    /** The value of a column with a path on one row. */
    pathColumn({ column, path, totalHop, scale }: ColumnPlan & { path: BoundPath }): Value {
        const currency = amountCurrency(path, 'key')
        if (totalHop < 0) return pathValue(path, currency)
        const type = column.aggregate
            ? aggregateType(column.aggregate, path.field.type, scale)
            : path.field.type
        return withCurrency({ type }, currency)
    }

    /** The value of a column on one row, before the rows are grouped. */
    rowValue(plan: ColumnPlan, at: string, open: OpenColumns = new Set()): Value {
        if (plan.nest > 0) {
            throw new Refused(at, "a child row column is not a value of the report's rows")
        }
        if (hasPath(plan)) return this.pathColumn(plan)
        const context = new FilterContext(this, this.plan.base, { open })
        const { id } = plan.column
        return enter(open, id, at, () =>
            this.columnValue('key', id, () => evaluate(context, formulaOf(plan), formulaAt(plan)))
        )
    }

    /** A currency that is read from each row, with a key for its totals when the definition gives one. */
    keyed(currency: Currency | undefined): Currency | undefined {
        if (currency?.kind !== 'read' || !this.#currencyKeys.has(currency.id)) return currency
        return { ...currency, kind: 'key' }
    }

    addCurrencyKey(currency: Currency | undefined) {
        if (currency?.kind === 'read') this.#currencyKeys.add(currency.id)
    }

    /** The currency of a total of this value. */
    totalCurrency({ currency }: Value, at: string): Currency | undefined {
        if (currency?.kind !== 'read') return currency
        throw (
            this.#currencyProblems.get(currency.id) ??
            new Refused(
                at,
                "this amount's currency is read per row, and the total has no currency key to group it by"
            )
        )
    }

    /**
     * A total of the amounts of a record or a lookup needs a key for each currency, so these are found before the totals.
     * `isTotal`: a total holds the formula.
     */
    findCurrencies(node: SpecNode, at: string, isTotal: boolean, seen: Set<string>) {
        if (isTotal && (node.record || node.op === 'lookup')) this.#findCurrency(node, at)
        else if (isTotal && node.col && !seen.has(node.col)) {
            const plan = this.plan.byId.get(node.col)
            if (plan?.column.formula && !plan.column.aggregate) {
                seen.add(node.col)
                this.findCurrencies(plan.column.formula, formulaAt(plan), true, seen)
            }
        }
        const isInside = isTotal || isAggregate(node) || isRunning(node)
        for (const [i, arg] of (node.args ?? []).entries()) {
            this.findCurrencies(arg, `${at}.args.${i}`, isInside, seen)
        }
    }

    /**
     * Two lookups with equal text have one id. The text of a lookup has the ids of the lookups inside it, not their text:
     * 32 lookups in each other around a long text would give 32 copies of the text.
     */
    lookupCurrencyId(node: SpecNode): string {
        const known = this.#lookupIds.get(node)
        if (known) return known
        const text = JSON.stringify(node, (_key, part: unknown) =>
            part !== node && isLookup(part) ? this.lookupCurrencyId(part) : part
        )
        const id = this.lookupTexts.get(text) ?? `lookup:${this.lookupTexts.size}`
        this.lookupTexts.set(text, id)
        this.#lookupIds.set(node, id)
        return id
    }

    #findCurrency(node: SpecNode, at: string) {
        const id = node.record
            ? recordCurrencyId(node.record, node.path ?? [])
            : this.lookupCurrencyId(node)
        if (this.#currencyKeys.has(id) || this.#currencyProblems.has(id)) return
        try {
            const { currency } = evaluate(new RecordFilterContext(this, this.plan.base), node, at)
            if (currency?.id === id) this.addCurrencyKey(currency)
        } catch (error) {
            // Its place can be one that no check reads, so only a total of this amount gives the problem
            if (!(error instanceof Refused)) throw error
            this.#currencyProblems.set(id, error)
        }
    }
}

export const recordCurrencyId = (group: string, path: readonly SpecHop[]) =>
    `record:${group}:${JSON.stringify(path)}`
const isLookup = (value: unknown): value is SpecNode =>
    typeof value === 'object' && value !== null && 'op' in value && value.op === 'lookup'

export const hasPath = (plan: ColumnPlan): plan is ColumnPlan & { path: BoundPath } =>
    plan.path !== undefined

export function formulaOf({ column, at }: ColumnPlan): SpecNode {
    if (column.formula) return column.formula
    throw new Refused(at, 'a column has a path or a formula')
}

export abstract class RowContext extends CheckContext {
    readonly isGrouped: boolean = false

    constructor(
        readonly checker: Checker,
        readonly open: OpenColumns = new Set()
    ) {
        super()
    }

    param(id: string, at: string): Value {
        return this.checker.param(id, at)
    }

    lookup(node: SpecNode, at: string): Value {
        return lookUp(this.checker, this, node, at)
    }
}

/** The rows of a source before they are grouped: the filter, a group key, the options of a param and a fill. */
export class FilterContext extends RowContext {
    /** `exists` is known here. */
    readonly #isFilter: boolean
    /** The rows are not those of the report: they are at the end of a link, or of another source. */
    readonly #isLinked: boolean

    constructor(
        checker: Checker,
        readonly source: SourceDefinition,
        options: { isFilter?: boolean; isLinked?: boolean; open?: OpenColumns } = {}
    ) {
        super(checker, options.open)
        this.#isFilter = options.isFilter === true
        this.#isLinked = options.isLinked === true
    }

    column(id: string, at: string): Value {
        if (this.#isLinked) {
            throw new Refused(at, 'a where reads paths of the linked rows, not report columns')
        }
        return this.checker.rowValue(this.checker.columnPlan(id, at), at, this.open)
    }

    path(path: readonly SpecHop[], at: string): Value {
        const bound = bindPath(this.checker.plan, this.source, path, at)
        return pathValue(bound, amountCurrency(bound, 'read'))
    }

    override record(_group: string, _path: readonly SpecHop[], at: string): Value {
        throw new Refused(
            at,
            'the filter, a group key and a fill read rows before they are grouped: read the field through a path'
        )
    }

    aggregate(op: Aggregate, _arg: SpecNode, _scale: number, at: string): Value {
        throw new Refused(at, `${op} totals rows: use it in a column, not in a filter or a group`)
    }

    running(op: string, _arg: SpecNode, at: string): Value {
        throw new Refused(at, `${op} reads the rows a report shows: use it in a column`)
    }

    override exists(node: SpecNode, at: string): Value {
        if (!this.#isFilter) return super.exists(node, at)
        const { end } = bindLinks(this.checker.plan, this.source, node.link ?? [], `${at}.link`)
        return checkExists(
            new FilterContext(this.checker, end, { isFilter: true, isLinked: true }),
            node,
            at
        )
    }
}

function checkExists(linked: Context, { where }: SpecNode, at: string): Value {
    if (where) checkWhere(linked, where, `${at}.where`)
    return { type: 'bool' }
}

export function checkWhere(context: Context, where: SpecNode, at: string) {
    const value = evaluate(context, where, at)
    conditionAt(value, at, 'where is a condition')
    return value
}

/** As a group key, but it can read the records of the groups: the amounts of a record or a lookup in a total. */
class RecordFilterContext extends FilterContext {
    override column(id: string, at: string): Value {
        const plan = this.checker.columnPlan(id, at)
        if (plan.path || plan.nest > 0 || plan.column.aggregate) return super.column(id, at)
        return enter(this.open, id, at, () =>
            this.checker.columnValue('record', id, () =>
                evaluate(this, formulaOf(plan), formulaAt(plan))
            )
        )
    }

    override record(group: string, path: readonly SpecHop[], at: string): Value {
        return this.checker.record(group, path, at).value
    }
}

/** The records that a group adds although they have no rows. It knows only the groups above. */
export class FillContext extends FilterContext {
    constructor(
        checker: Checker,
        source: SourceDefinition,
        /** The level of the group, from 1. */
        readonly level: number
    ) {
        super(checker, source, { isFilter: true, isLinked: true })
    }

    override column(id: string, at: string): Value {
        const above = this.checker.plan.groups.slice(0, this.level - 1)
        const group = above.find(({ column }) => column.column.id === id)
        if (!group) {
            throw new Refused(
                at,
                "a fill's where reads its records' fields, params, and the keys of the groups above it"
            )
        }
        if (group.group.bucket) return { type: 'text' }
        return this.checker.rowValue(group.column, at)
    }

    override record(group: string, path: readonly SpecHop[], at: string): Value {
        const { index, value } = this.checker.record(group, path, at)
        if (index < this.level - 1) return value
        throw new Refused(at, "a fill's where reads the records of the groups above it")
    }
}

/** The value of a running total or a percent over the rows of its place. */
export function runningValue(op: string, value: Value, at: string): Value {
    if (!isNumeric(value.type) || value.isRunning) {
        throw new Refused(at, `${op} needs a number that is not itself a running value`)
    }
    if (op === 'runningSum') return withCurrency({ type: sumType([value]) }, value.currency)
    if (op === 'percentOfSection' && value.type === 'bool') {
        throw new Refused(at, `${op} needs a number, not a yes/no value`)
    }
    return { type: 'percent' }
}

/** The detail rows, and the rows that a total adds. */
export class DetailContext extends RowContext {
    constructor(
        checker: Checker,
        open?: OpenColumns,
        /** The rows are the ones that a total adds. */
        readonly isInTotal = false
    ) {
        super(checker, open)
    }

    column(id: string, at: string): Value {
        const plan = this.checker.columnPlan(id, at)
        if (plan.nest > 0) throw new Refused(at, 'a formula does not read child row columns')
        if (hasPath(plan)) {
            if (plan.totalHop < 0 || !this.isInTotal) return this.checker.pathColumn(plan)
            throw new Refused(
                at,
                `a total of "${id}", itself a total across a to-many link, would double-count: use the column's own aggregate`
            )
        }
        return enter(this.open, id, at, () =>
            this.checker.columnValue(this.isInTotal ? 'total' : 'row', id, () =>
                evaluate(this, formulaOf(plan), formulaAt(plan))
            )
        )
    }

    path(path: readonly SpecHop[], at: string): Value {
        const bound = bindPath(this.checker.plan, this.checker.plan.base, path, at)
        return pathValue(bound, amountCurrency(bound, 'key'))
    }

    override record(group: string, path: readonly SpecHop[], at: string): Value {
        const { value } = this.checker.record(group, path, at)
        return { ...value, currency: this.checker.keyed(value.currency) }
    }

    aggregate(op: Aggregate, arg: SpecNode, scale: number, at: string): Value {
        if (this.isInTotal) throw new Refused(at, 'a total inside a total')
        const value = totalArgument(this, op, arg, scale, at)
        return withCurrency({ type: aggregateType(op, value.type, scale) }, value.currency)
    }

    running(op: string, arg: SpecNode, at: string): Value {
        if (this.isInTotal) throw new Refused(at, `${op} cannot be inside a total`)
        return runningValue(op, evaluate(this, arg, `${at}.args.0`), at)
    }
}

/** The value that a total adds, on each row. */
export function totalArgument(
    { checker, open }: RowContext,
    op: Aggregate,
    arg: SpecNode,
    scale: number,
    at: string
): Value {
    const value = evaluate(new DetailContext(checker, open, true), arg, `${at}.args.0`)
    checkAggregate(op, value.type, scale, `${at}.args.0`)
    return value
}

/** The rows of another source that a lookup reads. */
class LookupContext extends CheckContext {
    readonly isGrouped: boolean

    constructor(
        readonly checker: Checker,
        /** The place that has the lookup. */
        readonly around: Context,
        readonly source: SourceDefinition,
        readonly place: string
    ) {
        super()
        this.isGrouped = around.isGrouped
    }

    column(id: string, at: string): Value {
        return this.around.column(id, at)
    }

    path(path: readonly SpecHop[], at: string): Value {
        const bound = bindPath(this.checker.plan, this.source, path, at)
        return pathValue(bound, amountCurrency(bound, 'read', this.place))
    }

    param(id: string, at: string): Value {
        return this.checker.param(id, at)
    }

    lookup(node: SpecNode, at: string): Value {
        return lookUp(this.checker, this, node, at)
    }

    override record(group: string, path: readonly SpecHop[], at: string): Value {
        return this.around.record(group, path, at)
    }

    override subtotal(id: string, at: string): Value {
        return this.around.subtotal(id, at)
    }

    /** The place of the report around all lookups. */
    get row(): Context {
        return this.around instanceof LookupContext ? this.around.row : this.around
    }

    override outer(path: readonly SpecHop[], at: string): Value {
        const { base } = this.checker.plan
        const outerAt = `${at}.outer`
        if (hasToMany(this.checker, base, path)) {
            throw new Refused(
                outerAt,
                "outer reads one value of the report's row: a to-many link is not one"
            )
        }
        bindPath(this.checker.plan, base, path, outerAt)
        return this.row.path(path, outerAt)
    }

    aggregate(op: Aggregate, _arg: SpecNode, _scale: number, at: string): Value {
        throw new Refused(at, `${op} totals rows: a lookup reads one value per matching row`)
    }

    running(op: string, _arg: SpecNode, at: string): Value {
        throw new Refused(at, `${op} reads the rows a report shows: use it in a column`)
    }

    override exists(node: SpecNode, at: string): Value {
        const { end } = bindLinks(this.checker.plan, this.source, node.link ?? [], `${at}.link`)
        const linked = new LookupContext(this.checker, this.around, end, this.place)
        return checkExists(linked, node, at)
    }
}

function hasToMany({ plan }: Checker, base: SourceDefinition, path: readonly SpecHop[]): boolean {
    let source: SourceDefinition | undefined = base
    for (const step of path) {
        const link = source && step.link ? linkOf(source, step.link) : undefined
        if (link?.cardinality === 'toMany') return true
        if (link) source = plan.sources.get(link.target)
    }
    return false
}

function checkLookupParts(node: SpecNode, at: string) {
    const { op: _op, value: _value, ...others } = node
    if (countKinds(others) > 0 || node.bound) throw new Refused(at, NODE_KINDS)
    if ((node.args ?? []).length > 0 || node.link || node.scale !== undefined) {
        throw new Refused(at, 'lookup takes a source, a where, a value and a pick')
    }
}

function lookUp(checker: Checker, around: Context, node: SpecNode, at: string): Value {
    checkLookupParts(node, at)
    if (!node.source) throw new Refused(`${at}.source`, 'a lookup names its source')
    const source = checker.plan.sources.get(node.source)
    if (!source) {
        throw new Refused(
            `${at}.source`,
            `the source "${node.source}" does not exist`,
            'unknown_source'
        )
    }
    const read = checker.plan.lookups.get(node)
    if (!read) throw new Refused(`${at}.value`, 'a lookup names the value it reads')
    const place = `${around instanceof LookupContext ? around.place : ''}lookup ${source.key}`
    const context = new LookupContext(checker, around, source, place)
    const value = evaluate(context, read, `${at}.value`)
    const where = node.where && checkWhere(context, node.where, `${at}.where`)
    const isRunningValue = value.isRunning || where?.isRunning
    if (node.pick === 'count') return { type: 'number', isRunning: isRunningValue }
    if (node.pick === 'sum' && value.type !== 'number' && value.type !== 'money') {
        throw new Refused(`${at}.value`, 'pick sum adds numbers or amounts')
    }
    const picked: Value = {
        type: value.type,
        isRunning: isRunningValue,
        currency: value.currency,
        ...(node.pick !== 'sum' && {
            target: value.target,
            options: value.options,
            isShownText: value.isShownText,
        }),
    }
    if (value.currency?.kind !== 'read') return picked
    const currency: Currency = { ...value.currency, id: checker.lookupCurrencyId(node) }
    // Before the rows are grouped, an amount has no key, as in `FilterContext.path`: these values are kept, and the keys are
    // found one after the other
    const row = around instanceof LookupContext ? around.row : around
    const hasKeys = !around.isGrouped && !(row instanceof FilterContext)
    return { ...picked, currency: hasKeys ? checker.keyed(currency) : currency }
}
