import type { TablePart } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { type Stored, storedSql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { listRows } from '@tinycld/core/server/internal/reports/engine/sql/text'
import type { SourceField } from '@tinycld/core/shared/internal/reports/definition/sources'
import { dayBounds, type Zone } from '@tinycld/core/shared/internal/reports/zone'

// The filter runs outside the barrier, so it finds no rows by an index. A bound is what the filter says of one stored field,
// and it goes inside. It can keep a row that the filter leaves out, and it never leaves out a row that the filter keeps.

/** A stored field of the rows themselves, not of a linked record. */
export interface StoredField {
    /** The key of the field, or the `field` of the link. */
    readonly key: string
    readonly isLink: boolean
    readonly field: SourceField
}

export interface ColumnBound {
    readonly key: string
    readonly isLink: boolean
    test(column: Stored): Stored
    /** Whether a row of this part of a source can be inside. */
    canHold(part: TablePart): boolean
}

function boundOf(
    { key, isLink }: StoredField,
    test: ColumnBound['test'],
    holds: (value: string | number | boolean) => boolean = () => true
): ColumnBound {
    const canHold = ({ columns, values }: TablePart) => {
        const value = values.get(key)
        return columns.has(key) || (value !== undefined && holds(value))
    }
    return { key, isLink, test, canHold }
}

const TEXTS: readonly string[] = ['text', 'select', 'relation']

/** The stored text of the field is its value, so an index can find it. */
export const isTextField = ({ field }: StoredField) => TEXTS.includes(field.type)

// SQLite looks at an index with more care when it sees the values, but each one takes a place in the statement
const MOST_WRITTEN = 100

/** The field has one of these texts. */
export function textBound(
    stored: StoredField | undefined,
    values: readonly unknown[]
): ColumnBound[] {
    const texts = values.filter(value => typeof value === 'string')
    if (!stored || !isTextField(stored) || texts.length < values.length) return []
    if (texts.length === 0) return []
    const [only] = texts
    const list =
        texts.length > MOST_WRITTEN
            ? listRows(texts)
            : storedSql`(${storedSql.join(
                  texts.map(text => storedSql`${text}`),
                  ', '
              )})`
    const test = (column: Stored) =>
        texts.length === 1 && only !== undefined
            ? storedSql`${column} = ${only}`
            : storedSql`${column} IN ${list}`
    return [boundOf(stored, test, value => texts.some(text => text === value))]
}

const LAST_DAY = '9999-12-31'

/** The first text after those of a day. The day after the last one has a sign before its year, so it is no bound. */
const dayAfter = (day: string) =>
    day === LAST_DAY ? undefined : new Date(dayBounds(day)[1]).toISOString().slice(0, 10)

/** The field has a day from `from` to `to`. A side with no day is open. */
export function dayBound(
    stored: StoredField | undefined,
    { from, to }: { from?: string; to?: string },
    zone: Zone
): ColumnBound[] {
    if (!stored || (!from && !to)) return []
    const { type, textDay } = stored.field
    if (type !== 'date' && type !== 'datetime') return []
    // A day has no zone. An instant has the day that the clock of the reader shows
    const clock = type === 'datetime' ? zone : undefined
    const start = from && (textDay ? from : dayBounds(from, clock)[0])
    // A text can have a time after its day
    const end = to && (textDay ? dayAfter(to) : dayBounds(to, clock)[1])
    if (!from && end === undefined) return []
    const test = (column: Stored) =>
        storedSql.join(
            [
                ...(start === undefined || start === '' ? [] : [storedSql`${column} >= ${start}`]),
                ...(end === undefined || end === '' ? [] : [storedSql`${column} < ${end}`]),
            ],
            ' AND '
        )
    return [boundOf(stored, test)]
}
