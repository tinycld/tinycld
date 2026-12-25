import type {
    ColumnBound,
    StoredField,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import {
    anyTerm,
    type Expression,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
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
    | {
          /** Two codes with one id are read from the same place. */
          readonly id: string
          readonly fragment: Expression
          /** The source of the amount. */
          readonly of?: SourceDefinition
          /** The `<source>.<field>` that holds it. Two rows of one field can differ. */
          readonly field?: string
          readonly isParam?: boolean
          /** It is of the row around a lookup, so each row of the lookup has the same one. */
          readonly isAround?: boolean
          /** The currencies of a sum that reads them from more than one place. */
          readonly places?: readonly Code[]
      }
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
    /** For a condition: true where it can be unknown because it reads such a blank value. */
    readonly isUnknown?: Expression
    /** For a text that is a value of a select in one row and another text in the next one: what a reader sees. */
    readonly shown?: Expression
    readonly stored?: StoredField
    /** The value is the fiscal year of this field. */
    readonly fiscalYearOf?: StoredField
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

/** True where one of the marks is. Each is there one time, so the text does not double with each value that reads it. */
export const anyOf = (marks: readonly (Expression | undefined)[]) =>
    anyTerm(marks.filter(mark => mark !== undefined))

/** What a cell holds. The column has the options of a select, and none for a mix of a select and other texts. */
export const cellSql = ({ shown, fragment }: SqlValue) => shown ?? fragment

/** True where the value is blank for its currencies: also a condition that no other part of it decided. */
export const blankFor = ({ isMixed, isUnknown, fragment }: SqlValue) =>
    anyOf([isMixed, isUnknown && sql`(${isUnknown} AND ${fragment} IS NULL)`])

/** The value, and nothing where it would add amounts of two currencies. */
export function withBlank(value: SqlValue): SqlValue {
    const { isMixed, fragment } = value
    if (!isMixed) return value
    return { ...value, fragment: sql`(CASE WHEN ${isMixed} THEN NULL ELSE ${fragment} END)` }
}
