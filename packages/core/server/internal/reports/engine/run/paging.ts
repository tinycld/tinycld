import { type Expression, sql } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

export type KeyValue = string | number | null

/** One value that the rows are in the order of. */
export interface SortKey {
    /** What it sorts by. A cursor of another order is refused. */
    readonly of: string
    /** Its name in the rows. */
    readonly name: string
    readonly column: Expression
    readonly isDescending: boolean
    /** The type of its values, absent when both can occur. */
    readonly kind?: 'number' | 'text'
}

export const DEFAULT_PAGE = 200
export const MOST_ROWS = 1000

export function pageLimit(limit: number | undefined, most = MOST_ROWS): number {
    return limit === undefined || limit <= 0 ? DEFAULT_PAGE : Math.min(limit, most)
}

export const orderText = (keys: readonly SortKey[]) =>
    JSON.stringify(keys.map(({ of, isDescending }) => (isDescending ? [of, 'desc'] : [of])))

export const encoded = (cursor: unknown): string =>
    new TextEncoder()
        .encode(JSON.stringify(cursor))
        .toBase64({ alphabet: 'base64url', omitPadding: true })

/** The values of a row that a cursor holds. */
export const keyValuesOf = (
    keys: readonly SortKey[],
    row: Readonly<Record<string, CellValue>>
): KeyValue[] =>
    keys.map(({ name }) => {
        const value = row[name] ?? null
        return typeof value === 'boolean' ? Number(value) : value
    })

export const cursorOf = (keys: readonly SortKey[], row: Readonly<Record<string, CellValue>>) =>
    encoded({ k: orderText(keys), v: keyValuesOf(keys, row) })

export const badCursor = () =>
    new Refused('options.cursor', 'the cursor is not one this report gave')

export function decoded(text: string): unknown {
    if (!/^[A-Za-z0-9_-]+$/.test(text)) throw badCursor()
    try {
        const bytes = Uint8Array.fromBase64(text, { alphabet: 'base64url' })
        return JSON.parse(new TextDecoder().decode(bytes))
    } catch (error) {
        // With no memory left, the server ends the call, and the error can be null
        if (error === null) throw error
        throw badCursor()
    }
}

export function isKeyValue(
    value: unknown,
    { kind }: Pick<SortKey, 'kind'> = {}
): value is KeyValue {
    if (value === null) return true
    if (typeof value === 'number') return kind !== 'text'
    return typeof value === 'string' && kind !== 'number'
}

/** The values of the last row of the page before. */
export function readCursor(keys: readonly SortKey[], text: string): KeyValue[] {
    const cursor = decoded(text)
    if (typeof cursor !== 'object' || cursor === null) throw badCursor()
    if (!('k' in cursor && 'v' in cursor) || cursor.k !== orderText(keys)) throw badCursor()
    const values: unknown = cursor.v
    if (!Array.isArray(values) || values.length !== keys.length) throw badCursor()
    return keys.map((key, i) => {
        const value: unknown = values[i]
        if (isKeyValue(value, key)) return value
        throw badCursor()
    })
}

/** The rows after these values. The id is the last key, so no two rows are equal. */
export function rowsAfter(keys: readonly SortKey[], values: readonly KeyValue[]): Expression {
    let after = sql`0`
    for (const [i, { column, isDescending }] of [...keys.entries()].reverse()) {
        const value = values[i] ?? null
        // Nothing is the last value in both directions
        if (value === null) {
            after = sql`(${column} IS NULL AND ${after})`
            continue
        }
        const isAfter = isDescending ? sql`${column} < ${value}` : sql`${column} > ${value}`
        after = sql`(${column} IS NULL OR ${isAfter} OR (${column} = ${value} AND ${after}))`
    }
    return after
}

export const orderOf = (keys: readonly SortKey[]): Expression =>
    sql.join(
        keys.map(({ column, isDescending }) =>
            isDescending
                ? sql`(${column} IS NULL), ${column} DESC`
                : sql`(${column} IS NULL), ${column}`
        ),
        ', '
    )
