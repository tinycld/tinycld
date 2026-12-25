import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { codeSql } from '@tinycld/core/server/internal/reports/engine/compile/operators'
import {
    RowPlace,
    readPath,
    SourceRows,
} from '@tinycld/core/server/internal/reports/engine/compile/place'
import {
    labelOf,
    NO_NAME,
    optionLabel,
} from '@tinycld/core/server/internal/reports/engine/compile/shown'
import {
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type Expression,
    type Statement,
    type Step,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { listRows, naturalText } from '@tinycld/core/server/internal/reports/engine/sql/text'
import type { Checker } from '@tinycld/core/shared/internal/reports/definition/checker'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
import { shownType } from '@tinycld/core/shared/internal/reports/definition/paths'
import type {
    BoundPath,
    OptionsPlan,
    ResultType,
} from '@tinycld/core/shared/internal/reports/definition/plan'

// The options of a choice param that come from a source.

interface Shown {
    readonly text: Expression
    readonly code: Expression
}

const asText = (value: Expression) => sql`CAST(${value} AS TEXT)`

/** One value for each option, from the rows with its value. */
const oneOf = (value: Expression) => sql`coalesce(min(NULLIF(${value}, '')), '')`

/** One statement over the options of a param: make a new one for each statement. */
export class OptionRows {
    readonly #source: SourceRows
    readonly #facts: Facts

    constructor(
        readonly plan: OptionsPlan,
        checker: Checker,
        tables: ReadonlyMap<string, SourceTable>,
        facts: Facts
    ) {
        this.#facts = facts
        this.#source = new SourceRows(checker, tables, facts, plan.source.key)
    }

    #place(isFilter: boolean) {
        return new RowPlace(this.#source, this.#source.rows, this.plan.source, isFilter)
    }

    #code({ code }: SqlValue): Expression {
        return code ? codeSql(code, this.#facts) : sql`NULL`
    }

    #read(path: BoundPath): SqlValue {
        return readPath(this.#source.rows, path)
    }

    /** What a reader sees for a path. */
    #shown(path: BoundPath): Shown {
        const value = this.#read(path)
        const label = value.target ? labelOf(value) : value
        let text = label.options
            ? optionLabel(label.fragment, label.options)
            : asText(label.fragment)
        if (label.type === 'bool') {
            text = sql`(CASE WHEN ${label.fragment} THEN 'Yes' WHEN NOT ${label.fragment} THEN 'No' END)`
        }
        if (value.target) {
            text = sql`(CASE WHEN ${value.fragment} IS NOT NULL THEN coalesce(NULLIF(${text}, ''), ${NO_NAME}) END)`
        }
        return { text, code: this.#code(label) }
    }

    #label(): Shown {
        const { from, label, at } = this.plan
        if (label) return this.#shown(label)
        if (!from.labelFormula) throw new Error('options have a label')
        const place = this.#place(false)
        const value = withBlank(evaluate(place, from.labelFormula, `${at}.labelFormula`))
        return { text: value.isUnset ? sql`NULL` : value.fragment, code: sql`NULL` }
    }

    /** The value of a group as a text. Two amounts in two currencies are two groups. */
    #group(path: BoundPath): Expression {
        const value = this.#read(path)
        const text = asText(value.fragment)
        if (path.field.type !== 'money') return text
        return sql`${text} || coalesce(' ' || ${this.#code(value)}, '')`
    }

    /** The options with these values, in the order of the picker: `value`, `label` and `code`. */
    options(values: readonly string[]): Statement {
        const { sources, steps, names: n } = this.#compile()
        const { plan } = this
        return statement(
            sources,
            sql`SELECT ${n.value} AS value, ${n.label} AS label, ${n.code} AS code
                FROM (SELECT ${n.value}, ${n.label}, ${n.code}, ${n.group}, ${n.order} FROM ${n.options})
                JOIN ${n.groups} ON ${n.groupKey} = ${n.group}
                WHERE ${n.value} IN ${listRows(values)}
                ORDER BY ${groupOrder(plan, n)}, ${optionOrder(plan, n)}`,
            steps
        )
    }

    /** The groups with these values, in the order of the picker: `label` and `code`. */
    groups(groups: readonly string[], most: number): Statement {
        const { sources, steps, names: n } = this.#compile()
        return statement(
            sources,
            sql`SELECT ${n.groupLabel} AS label, ${n.groupCode} AS code FROM ${n.groups}
                WHERE ${n.groupKey} IN ${listRows(groups)} ORDER BY ${groupOrder(this.plan, n)} LIMIT ${most}`,
            steps
        )
    }

    /** The values of the options in these groups: `value`. */
    valuesOf(groups: readonly string[]): Statement {
        const { sources, steps, names: n } = this.#compile()
        return statement(
            sources,
            sql`SELECT ${n.value} AS value FROM ${n.options} WHERE ${n.group} IN ${listRows(groups)}`,
            steps
        )
    }

    #compile(): { sources: ReturnType<SourceRows['sources']>; steps: Step[]; names: OptionNames } {
        const { plan } = this
        const { names } = this.#source
        const value = asText(this.#read(plan.value).fragment)
        const label = this.#label()
        const group = plan.group && this.#group(plan.group)
        const groupLabel = plan.group && this.#shown(plan.group)
        const { groupOrder, order, from, at } = plan
        const none = sql`NULL`
        const groupValue = groupOrder.by === 'path' ? this.#read(groupOrder.path).fragment : none
        const optionValue = order ? this.#read(order).fragment : none
        let where = sql`1`
        if (from.where) {
            const condition = evaluate(this.#place(true), from.where, `${at}.where`)
            if (!condition.isUnset) where = sql`coalesce(${condition.fragment}, 0)`
            for (const bound of condition.bounds ?? []) this.#source.rows.bound(bound)
        }
        const [rows, options, groups] = [names.next('o'), names.next('o'), names.next('o')]
        const n: OptionNames = {
            options: sql`${options}`,
            groups: sql`${groups}`,
            value: sql`${names.next('w')}`,
            label: sql`${names.next('w')}`,
            code: sql`${names.next('w')}`,
            group: sql`${names.next('w')}`,
            order: sql`${names.next('w')}`,
            groupLabel: sql`${names.next('w')}`,
            groupCode: sql`${names.next('w')}`,
            groupValue: sql`${names.next('w')}`,
            groupKey: sql`${names.next('w')}`,
        }
        const computed = this.#source.computed.steps(sql`${this.#source.rows.name}`)
        const steps: Step[] = [
            ...computed.steps,
            {
                name: rows,
                select: sql`SELECT ${value} AS ${n.value}, ${label.text} AS ${n.label}, ${label.code} AS ${n.code},
                    ${group ?? none} AS ${n.group}, ${groupLabel?.text ?? none} AS ${n.groupLabel},
                    ${groupLabel?.code ?? none} AS ${n.groupCode}, ${groupValue} AS ${n.groupValue}, ${optionValue} AS ${n.order}
                    FROM ${computed.from} WHERE ${where} AND ${value} IS NOT NULL`,
            },
            {
                name: options,
                select: sql`SELECT ${n.value}, ${oneOf(n.label)} AS ${n.label}, min(${n.code}) AS ${n.code},
                    ${oneOf(n.group)} AS ${n.group}, min(NULLIF(${n.order}, '')) AS ${n.order},
                    min(NULLIF(${n.groupValue}, '')) AS ${n.groupValue}
                    FROM ${rows} GROUP BY ${n.value}`,
            },
            {
                name: groups,
                select: sql`SELECT g AS ${n.groupKey}, coalesce(l, '') AS ${n.groupLabel}, c AS ${n.groupCode}, m AS ${n.groupValue}
                    FROM (SELECT ${n.group} AS g, min(${n.groupValue}) AS m FROM ${options} GROUP BY ${n.group})
                    LEFT JOIN (SELECT coalesce(${n.group}, '') AS k, min(${n.groupLabel}) AS l, min(${n.groupCode}) AS c
                        FROM ${rows} GROUP BY 1) ON k = g`,
            },
        ]
        return { sources: this.#source.sources(), steps, names: n }
    }
}

interface OptionNames {
    readonly options: Expression
    readonly groups: Expression
    readonly value: Expression
    readonly label: Expression
    readonly code: Expression
    readonly group: Expression
    readonly order: Expression
    readonly groupLabel: Expression
    readonly groupCode: Expression
    readonly groupValue: Expression
    readonly groupKey: Expression
}

// "4" comes before "190"
const labelOrder = (label: Expression, type: ResultType) =>
    type === 'number' || type === 'money' || type === 'percent'
        ? sql`CAST(${label} AS REAL)`
        : label

/** The place of a value in the options of its field. A value that is no option comes after them. */
function declaredOrder(value: Expression, { group }: OptionsPlan): Expression {
    const options = group?.field.options ?? []
    const list = JSON.stringify(options.map(option => option.value))
    return sql`coalesce((SELECT min(j.key) FROM json_each(${list}) AS j WHERE j.value = ${value}), ${options.length})`
}

function groupOrder(plan: OptionsPlan, n: OptionNames): Expression {
    const keys = [sql`${n.groupKey} <> ''`]
    if (plan.groupOrder.by === 'declared') keys.push(declaredOrder(n.groupKey, plan))
    if (plan.groupOrder.by === 'path') {
        keys.push(sql`${n.groupValue} IS NULL`, n.groupValue)
    }
    const type = plan.group ? shownType(plan.group) : 'text'
    keys.push(labelOrder(n.groupLabel, type), n.groupKey)
    return sql.join(keys, ', ')
}

function optionOrder(plan: OptionsPlan, n: OptionNames): Expression {
    const type = plan.label ? shownType(plan.label) : 'text'
    const label = plan.from.natural ? naturalText(n.label) : labelOrder(n.label, type)
    return sql`${n.order} IS NULL, ${n.order}, ${n.label} <> '', ${label}, ${n.label}, ${n.value}`
}
