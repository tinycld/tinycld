import type {
    ColumnBound,
    StoredField,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import { type Expression, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import type { Value } from '@tinycld/core/shared/internal/reports/definition/values'

/** A part of a formula that a later task of the engine compiles. */
export class NotBuilt extends Error {
    constructor(what: string) {
        super(`the engine has no ${what} yet`)
        this.name = 'NotBuilt'
    }
}

/** Where the code of the currency of an amount is. */
export type Code =
    /** `id`: two codes with one id are read from the same place. `of`: the source of the amount. */
    | { readonly id: string; readonly fragment: Expression; readonly of?: SourceDefinition }
    | { readonly source: SourceDefinition }

export type Constant = string | number | boolean | null

/**
 * A value of a formula with its SQL. A `date` is a text `YYYY-MM-DD`, and a `datetime` is a number of milliseconds. The SQL
 * reads names of the sets of rows (`RowSet`) and of the steps after them, never a table.
 */
export interface SqlValue extends Value {
    readonly fragment: Expression
    /** A param with no value, or a condition of a filter with one: that condition does not count. */
    readonly isUnset?: boolean
    /** A value that is the same for each row. */
    readonly constant?: Constant
    /** For `in`. */
    readonly list?: readonly (string | number)[]
    /** The days of a date range param. Both are '' for all dates. */
    readonly range?: { readonly from: string; readonly to: string }
    readonly code?: Code
    /** True where the value is blank because it would add amounts of two currencies. */
    readonly isMixed?: Expression
    readonly stored?: StoredField
    /** What a condition says of the stored fields. */
    readonly bounds?: readonly ColumnBound[]
    /** The value of the field that shows the record whose id this is. It is null for a hidden record. */
    label?: (chosen?: string) => SqlValue
}

export function constantValue(value: Value, constant: Constant): SqlValue {
    const bound = typeof constant === 'boolean' ? Number(constant) : constant
    return { ...value, fragment: sql`${bound}`, constant }
}

export const conditionOf = (condition: Expression): SqlValue => ({
    type: 'bool',
    fragment: condition,
})
export const UNSET_CONDITION: SqlValue = { type: 'bool', fragment: sql`1`, isUnset: true }

export const codeId = (code: Code) => ('id' in code ? code.id : `source:${code.source.key}`)
