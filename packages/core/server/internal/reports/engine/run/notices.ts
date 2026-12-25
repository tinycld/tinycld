import type { ProbePlan } from '@tinycld/core/server/internal/reports/engine/compile/flat'
import type { PivotColumns } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import type { RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'
import type { LoadedSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ColumnPlan, Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { Notice } from '@tinycld/core/shared/internal/reports/types'

// What the reader learns of the run beside its rows.

/** What a run found of amounts in more than one currency. The columns are by their ids, in the order of the report. */
export interface MixedAmounts {
    /** With totals apart for each currency. */
    readonly apart: readonly string[]
    /** With a cell that would add amounts of two currencies. */
    readonly blank: readonly string[]
    /** The conditions and the sort keys that read such an amount, by their place in the definition. */
    readonly conditions: ReadonlySet<string>
}

/** The places whose mark is true in one of the rows. */
export const markedPlaces = (probes: readonly ProbePlan[], rows: readonly RawRow[]) =>
    probes.flatMap(({ at, name }) => (rows.some(row => row[name]) ? [at] : []))

const PARTS = ['filter', 'columns', 'sort', 'groups', 'layout', 'detail']
const placeOf = (at: string) => PARTS.indexOf(at.split('.')[0] ?? '')

const nameOf = (plan: ColumnPlan | undefined) => plan?.column.label || plan?.column.id || ''

const GROUP_PARTS: Readonly<Record<string, string>> = {
    having: 'the having',
    inline: 'the inline condition',
    muted: 'the muted condition',
    label: 'the label',
    fill: 'the fill',
    opening: 'the opening row',
}

/** The part of the definition that has the formula, in words. */
function ownerOf({ columns, groups, spec }: Plan, at: string): string {
    const [part, index = '', name = ''] = at.split('.')
    const i = Number(index)
    if (part === 'columns') return `the "${nameOf(columns[i])}" column`
    if (part === 'sort') return `sort key ${i + 1}`
    if (part === 'detail') return 'the detail label'
    if (part === 'layout') return `the computed row "${spec.layout?.[i]?.row ?? ''}"`
    if (part !== 'groups') return 'the filter'
    return `${GROUP_PARTS[name]} of the "${nameOf(groups[i]?.column)}" group`
}

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1)

const isOfLookup = (at: string) => at.endsWith('.where') && !/^groups\.\d+\.fill\.where$/.test(at)

function sentenceOf(plan: Plan, at: string): string {
    const owner = ownerOf(plan, at)
    const unknown =
        'reads a looked-up total that mixes currencies, so that total counts as unknown there.'
    if (isOfLookup(at)) return `The where of a lookup in ${owner} ${unknown}`
    if (!at.startsWith('sort.')) return `${capital(owner)} ${unknown}`
    const key = plan.sort.find(sort => sort.at === at)
    const name = key?.column ? `The sort by "${nameOf(key.column)}"` : `The formula of ${owner}`
    return `${name} reads a looked-up total that mixes currencies, so it sorts as blank there.`
}

function mixedNotice(plan: Plan, { apart, blank, conditions }: MixedAmounts): Notice[] {
    const places = [...conditions].sort((a, b) => placeOf(a) - placeOf(b))
    const columns = [...new Set([...apart, ...blank])]
    const sentences = places.map(at => sentenceOf(plan, at))
    if (blank.length > 0) {
        sentences.unshift('A looked-up total mixes currencies, so it shows no value.')
    }
    if (apart.length > 0) {
        const hasTotals = plan.groups.length > 0 || !plan.spec.noTotal
        sentences.unshift(
            hasTotals
                ? 'Amounts in different currencies are totalled apart, one row per currency.'
                : 'The amounts are in different currencies.'
        )
    }
    if (sentences.length === 0) return []
    return [
        {
            code: 'mixedCurrency',
            message: sentences.join(' '),
            ...(sentences.length > 1 && { parts: sentences }),
            ...(columns.length > 0 && { columns }),
            ...(places.length > 0 && { conditions: places }),
        },
    ]
}

export function pivotNotices(pivot: PivotColumns | undefined): Notice[] {
    if (!pivot?.leftOut) return []
    const { columns, leftOut } = pivot
    const message = `The pivot shows its first ${columns.length} columns; ${leftOut} more are left out.`
    return [{ code: 'pivotCap', message, leftOut }]
}

/** `ofRows`: those of the rows that the run read. */
export function noticesOf(
    { aliased, plan }: LoadedSpec,
    ofRows: readonly Notice[],
    mixed: MixedAmounts
): Notice[] {
    const renamed: Notice = {
        code: 'aliased',
        message: 'Some fields of the report were renamed; it uses their new names.',
        aliases: aliased.map(alias => ({ ...alias })),
    }
    return [...(aliased.length > 0 ? [renamed] : []), ...ofRows, ...mixedNotice(plan, mixed)]
}
