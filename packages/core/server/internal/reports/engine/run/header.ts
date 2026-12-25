import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { type Bucket, bucketed } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import { codeSql } from '@tinycld/core/server/internal/reports/engine/compile/operators'
import { RunPlace, Scope } from '@tinycld/core/server/internal/reports/engine/compile/place'
import {
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import { labelText } from '@tinycld/core/server/internal/reports/engine/run/labels'
import {
    alias,
    rowsSql,
    type Statement,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { Checker } from '@tinycld/core/shared/internal/reports/definition/checker'
import { evaluate } from '@tinycld/core/shared/internal/reports/definition/context'
import type { RunParam } from '@tinycld/core/shared/internal/reports/definition/params'
import { shownType } from '@tinycld/core/shared/internal/reports/definition/paths'
import type { ResultType } from '@tinycld/core/shared/internal/reports/definition/plan'
import {
    HEADER_LABEL_TOKEN,
    LABEL_VALUE_TOKEN,
    type ParamDef,
    type SpecNode,
} from '@tinycld/core/shared/internal/reports/definition/schema'
import { groupPickText, MAX_OPTION_GROUPS } from '@tinycld/core/shared/internal/reports/params'
import type { CellValue, FieldType } from '@tinycld/core/shared/internal/reports/types'

// The values that a run has one time: the headings of the columns, the columns that it shows, and the lines of the header.

export interface RunValue {
    readonly value: CellValue
    readonly type: ResultType
    readonly currency: string
    /** It is only a param with no value. */
    readonly isUnset: boolean
}

/** These formulas read no row of the report, so its rows are one row of nothing. `scope` has the rows of their lookups. */
function runValues(values: readonly SqlValue[], facts: RunFacts, scope: Scope): Statement {
    const cells = values.flatMap((value, i) => [
        sql`${value.isUnset ? null : value.fragment} AS ${alias(`d${i}`)}`,
        sql`${value.code ? codeSql(value.code, facts) : null} AS ${alias(`k${i}`)}`,
    ])
    const one = alias('v')
    return statement(
        [{ name: one, rows: rowsSql`SELECT 1 AS ${alias('one')}` }, ...scope.sources()],
        sql`SELECT ${sql.join(cells, ', ')} FROM ${one}`
    )
}

export async function readRunValues(
    formulas: readonly { node: SpecNode; at: string; bucket?: Bucket }[],
    facts: RunFacts
): Promise<RunValue[]> {
    if (formulas.length === 0) return []
    const { values, text } = await withFacts(() => {
        const scope = new Scope(new Checker(facts.plan), facts.tables, facts)
        const place = new RunPlace(scope)
        const compiled = formulas.map(({ node, at, bucket }) => {
            const value = withBlank(evaluate<SqlValue>(place, node, at))
            return bucket && !value.isUnset ? bucketed(value, bucket, facts) : value
        })
        return { values: compiled, text: runValues(compiled, facts, scope) }
    })
    const [row = {}] = await facts.all<Record<string, CellValue>>(text)
    return values.map(({ type, isUnset = false }, i) => ({
        value: row[`d${i}`] ?? null,
        type,
        isUnset,
        currency: String(row[`k${i}`] ?? ''),
    }))
}

/** A value that a heading or a line shows, or null for a blank one. */
export function shownValue({
    value,
    type,
}: RunValue): { value: CellValue; type: FieldType } | null {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return null
    return { value, type: type || 'text' }
}

/** The lines of `header` in the definition. A line with a blank value is ''. */
export async function valueLines(facts: RunFacts): Promise<string[]> {
    const lines = facts.plan.spec.header ?? []
    const values = await readRunValues(
        lines.map(({ value }, i) => ({ node: value, at: `header.${i}.value` })),
        facts
    )
    return lines.map(({ text }, i) => {
        const value = values[i]
        const shown = value && shownValue(value)
        if (!shown) return ''
        const words = labelText(shown.value, shown.type, value.currency, facts.zone)
        return text.replace(LABEL_VALUE_TOKEN, () => words)
    })
}

function listedLabels({ options = [] }: ParamDef, values: readonly string[]): string[] {
    const first = options.filter(
        ({ value }, i) => options.findIndex(option => option.value === value) === i
    )
    return first.filter(({ value }) => values.includes(value)).map(option => option.label)
}

interface PickRow {
    readonly label: string
    readonly code: string | null
}

const textOf = ({ label, code }: PickRow, type: ResultType, { zone }: RunFacts) =>
    // The statement gives Yes and No already
    labelText(label, type === 'bool' ? 'text' : type, code ?? '', zone)

async function pickedLabels(def: ParamDef, param: RunParam | undefined, facts: RunFacts) {
    if (!param || 'unset' in param) return []
    const single = 'text' in param ? [param.text] : []
    const { list: values, groups } = 'list' in param ? param : { list: single, groups: [] }
    if (!def.optionsFrom) return listedLabels(def, values)
    const plan = facts.plan.options.get(def.id)
    if (!plan) throw new Error(`the param ${def.id} has no options`)
    const labels: string[] = []
    if (values.length > 0) {
        const type = plan.label ? shownType(plan.label) : 'text'
        const rows = await facts.options<PickRow>(plan, options => options.options(values))
        labels.push(...rows.map(row => textOf(row, type, facts)))
    }
    if (groups.length > 0 && plan.group) {
        const type = shownType(plan.group)
        const rows = await facts.options<PickRow>(plan, options =>
            options.groups(groups, MAX_OPTION_GROUPS)
        )
        labels.push(...rows.map(row => groupPickText(def, textOf(row, type, facts))))
    }
    return labels
}

/** One line for each param with a `header`: '' when it has no pick that the reader may see. */
export async function paramLines(facts: RunFacts): Promise<string[]> {
    const lines: string[] = []
    for (const def of facts.plan.spec.params ?? []) {
        if (!def.header) continue
        const labels = await pickedLabels(def, facts.params.get(def.id), facts)
        const text = def.header.split(HEADER_LABEL_TOKEN).join(labels.join(', '))
        lines.push(labels.length > 0 ? text : '')
    }
    return lines
}
