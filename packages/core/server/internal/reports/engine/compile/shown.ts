import { NotBuilt, type SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import { type Expression, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { SelectOption } from '@tinycld/core/shared/internal/reports/types'

// What a reader sees for a value: the label of a record or of an option.

/** The label of a visible record whose field is empty. */
export const NO_NAME = '(no name)'

/** The label of an option. A value that is no option stays as it is. */
export function optionLabel(value: Expression, options: readonly SelectOption[]): Expression {
    if (options.length === 0) return value
    const labels = new Map(options.toReversed().map(option => [option.value, option.label]))
    // One bound value for all options: a list of pairs, because a key of an object is no value
    const pairs = JSON.stringify([...labels])
    return sql`coalesce((SELECT j.value ->> 1 FROM json_each(${pairs}) AS j WHERE j.value ->> 0 = ${value}), ${value})`
}

export function labelOf(id: SqlValue): SqlValue {
    if (id.label) return id.label()
    throw new NotBuilt('label of a computed link')
}

/** The label as a key of a sort: null for a hidden record and for one with no name. */
export function labelKey(id: SqlValue): SqlValue {
    const label = labelOf(id)
    const shown = label.options ? optionLabel(label.fragment, label.options) : label.fragment
    return { ...label, fragment: sql`NULLIF(${shown}, '')` }
}

/** The text of a value for a search. */
export function shownText(value: SqlValue): Expression {
    if (value.target) return sql`coalesce(${labelKey(value).fragment}, '')`
    return value.options ? optionLabel(value.fragment, value.options) : value.fragment
}
