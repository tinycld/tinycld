import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import { BLANK } from '@tinycld/core/server/internal/reports/engine/run/labels'
import {
    cursorOf,
    readCursor,
    rowsAfter,
    type SortKey,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'
import { shownType } from '@tinycld/core/shared/internal/reports/definition/paths'
import type {
    BoundPath,
    OptionsPlan,
    ResultType,
} from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import { MAX_OPTION_GROUPS } from '@tinycld/core/shared/internal/reports/params'
import type {
    CellValue,
    ParamOption,
    ParamOptionGroup,
    ParamOptionsPage,
} from '@tinycld/core/shared/internal/reports/types'

const DEFAULT_OPTIONS = 50

/** Which options a picker asks for. */
export interface OptionsAsk {
    /** A part of the label, with any case. */
    readonly search?: string
    /** The value of one group. */
    readonly group?: string
    /** `next` of the page before. */
    readonly after?: string
    readonly limit?: number
}

/** The types whose label the client writes with the formats of the reader. The statement gives Yes and No already. */
const TYPED: readonly ResultType[] = ['number', 'money', 'percent', 'date', 'datetime']

interface LabelRow {
    readonly value: string
    readonly label: string
    readonly code: string | null
}

type OptionRow = LabelRow & { readonly group: string } & Readonly<Record<string, CellValue>>

function labelled({ value, label, code }: LabelRow, path: BoundPath | undefined): ParamOptionGroup {
    const type = path ? shownType(path) : ''
    if (label === '') return { value, label: BLANK }
    if (type === '' || !TYPED.includes(type)) return { value, label }
    return { value, label, type, ...(code && { currency: code }) }
}

const optionOf = (row: OptionRow, { label }: OptionsPlan): ParamOption => ({
    ...labelled(row, label),
    ...(row.group && { group: row.group }),
})

function afterCursor(keys: readonly SortKey[], cursor: string) {
    try {
        return rowsAfter(keys, readCursor(keys, cursor))
    } catch (error) {
        rethrowIfMemoryEnded(error)
        // The request has its cursor at another path than a run
        if (error instanceof Refused) {
            throw new Refused('after', 'the cursor is not one this list gave')
        }
        throw error
    }
}

/** The options with these values that the reader can see. */
export async function labelledOptions(
    facts: RunFacts,
    plan: OptionsPlan,
    values: readonly string[]
): Promise<ParamOption[]> {
    const rows = await facts.options<OptionRow>(plan, options => options.options(values))
    return rows.map(row => optionOf(row, plan))
}

async function groupsOf(facts: RunFacts, plan: OptionsPlan, search: string | undefined) {
    const rows = await facts.options<LabelRow>(plan, options =>
        options.groupsWith(search, MAX_OPTION_GROUPS + 1)
    )
    const groups = rows.slice(0, MAX_OPTION_GROUPS).map(row => labelled(row, plan.group))
    return { groups, ...(rows.length > groups.length && { groupsCut: true }) }
}

/** One page of the options that the reader can see. The first page also has the groups of all options of the search. */
export async function optionsPage(
    facts: RunFacts,
    plan: OptionsPlan,
    { search, group, after, limit = DEFAULT_OPTIONS }: OptionsAsk
): Promise<ParamOptionsPage> {
    let keys: readonly SortKey[] = []
    const rows = await facts.options<OptionRow>(plan, options => {
        const page = options.page({
            search,
            group,
            // One more tells that there is a next page
            most: limit + 1,
            ...(after !== undefined && {
                after: (sorts: readonly SortKey[]) => afterCursor(sorts, after),
            }),
        })
        keys = page.keys
        return page.statement
    })
    const shown = rows.slice(0, limit)
    const last = shown.at(-1)
    const hasGroups = plan.group && after === undefined
    return {
        options: shown.map(row => optionOf(row, plan)),
        ...(hasGroups ? await groupsOf(facts, plan, search) : { groups: [] }),
        ...(last && rows.length > limit && { next: cursorOf(keys, last) }),
    }
}
