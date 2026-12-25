import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { operatorSql } from '@tinycld/core/server/internal/reports/engine/compile/operators'
import {
    Names,
    type Parent,
    RowSet,
} from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    type Code,
    conditionOf,
    constantValue,
    NotBuilt,
    type SqlValue,
    UNSET_CONDITION,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { type Source, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { Checker } from '@tinycld/core/shared/internal/reports/definition/checker'
import {
    type Call,
    Context,
    evaluate,
} from '@tinycld/core/shared/internal/reports/definition/context'
import { amountCurrency } from '@tinycld/core/shared/internal/reports/definition/currency'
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
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

// The places of a formula, with the SQL of its parts. The classes of `definition/checker` are the same places for the checks:
// `loadSpec` ran them, so a formula here is correct. The types come from the same functions as there.

/** What all places of one statement share: the rows of a source, and the linked rows that a formula asks for. */
export class SourceRows {
    readonly names = new Names()
    readonly rows: RowSet
    readonly #sets: RowSet[]

    constructor(
        readonly checker: Checker,
        readonly tables: ReadonlyMap<string, SourceTable>,
        readonly facts: Facts,
        source: string
    ) {
        this.rows = new RowSet(this.names, tables, source)
        this.#sets = [this.rows]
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
        return this.#sets.map(set => set.source())
    }
}

/** The amounts here keep their currency for the totals, or only for a comparison. */
export type CurrencyUse = 'key' | 'read'

/** The currency of the amount at the end of a path. */
export function codeOfPath(rows: RowSet, path: BoundPath): Code | undefined {
    const { field, source, hops } = path
    const currency = amountCurrency(path, 'read')
    if (!currency) return
    if (!field.currency) return { source }
    const holder = requireField(source, field.currency, '')
    return { id: currency.id, of: source, fragment: sql`${rows.field(hops, holder)}` }
}

/** The value of the field at the end of a path. */
export function readPath(
    rows: RowSet,
    path: BoundPath,
    {
        type,
        before = [],
        addKey,
    }: { type?: Value; before?: readonly Hop[]; addKey?: (code: Code) => void } = {}
): SqlValue {
    const hops = [...before, ...path.hops]
    const { field, target } = path
    const currency = amountCurrency({ ...path, hops }, 'read')
    const value: Value = type ?? pathValue(path, currency)
    const [first] = hops
    const isIdOfLink = field.key === 'id' && hops.length === 1 && first?.link.field
    const stored =
        hops.length === 0
            ? { key: field.key, isLink: false, field }
            : isIdOfLink
              ? { key: first?.link.field ?? '', isLink: true, field }
              : undefined
    const code = codeOfPath(rows, { ...path, hops })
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
            return readPath(rows, {
                hops: [...hops],
                field: shown,
                source: target,
                endsAtLink: false,
            })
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
        const code = currency ? { id: `param:${currency}`, fragment: sql`${currency}` } : undefined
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

    constructor(
        readonly checker: Checker,
        readonly facts: Facts
    ) {
        super()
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

    bound(value: Value, { range }: SqlValue, bound: 'from' | 'to'): SqlValue {
        const day = range?.[bound] || null
        return { ...constantValue(value, day), isUnset: range === undefined }
    }

    operator(value: Value, call: Call<SqlValue>): SqlValue {
        return operatorSql(value, call, this.facts, this.isFilter)
    }

    lookup(): SqlValue {
        throw new NotBuilt('lookup')
    }

    aggregate(_op: Aggregate, _arg: SpecNode, _scale: number, _at: string): SqlValue {
        throw new NotBuilt('total in a formula')
    }

    running(): SqlValue {
        throw new NotBuilt('running value')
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
        readonly scope: SourceRows,
        readonly rows: RowSet,
        readonly source: SourceDefinition,
        override readonly isFilter: boolean,
        /** The links from the rows to the records. */
        readonly hops: readonly Hop[] = []
    ) {
        super(scope.checker, scope.facts)
    }

    column(id: string, _at: string): SqlValue {
        throw new Error(`the rows here have no column ${id}`)
    }

    path(path: readonly SpecHop[], at: string): SqlValue {
        const bound = bindPath(this.checker.plan, this.source, path, at)
        return readPath(this.rows, bound, { before: this.hops })
    }

    override exists(node: SpecNode, at: string): SqlValue {
        const { hops, end } = bindLinks(this.checker.plan, this.source, node.link ?? [], at)
        const found = this.#exists(
            this.rows,
            [...this.hops, ...hops],
            end,
            node.where,
            `${at}.where`
        )
        if (found.isUnset || node.op === 'exists') return found
        return conditionOf(sql`(NOT ${found.fragment})`)
    }

    /** It is true or false, never null. */
    #exists(
        rows: RowSet,
        hops: readonly Hop[],
        end: SourceDefinition,
        where: SpecNode | undefined,
        at: string
    ): SqlValue {
        const many = hops.findIndex(hop => hop.link.cardinality === 'toMany')
        const link = hops[many]
        if (link) {
            const parents = hops.slice(0, many)
            const linked = this.scope.linkedRows(rows, parents, link)
            const inner = this.#exists(linked, hops.slice(many + 1), end, where, at)
            if (inner.isUnset) return inner
            return conditionOf(
                sql`coalesce(${rows.id(parents)} IN (SELECT ${linked.parentId ?? null} FROM ${linked.name} WHERE ${inner.fragment}), 0)`
            )
        }
        const isThere = sql`${rows.id(hops)} IS NOT NULL`
        if (!where) return conditionOf(sql`(${isThere})`)
        const condition = evaluate(new RowPlace(this.scope, rows, end, true, hops), where, at)
        if (condition.isUnset) return UNSET_CONDITION
        return conditionOf(sql`(${isThere} AND coalesce(${condition.fragment}, 0))`)
    }
}
