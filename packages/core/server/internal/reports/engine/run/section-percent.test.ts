import { DatabaseSync } from 'node:sqlite'
import { percentOfSection } from '@tinycld/core/server/internal/reports/engine/run/section-percent'
import {
    alias,
    rowsSql,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { percent } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { plainStatement } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { expect, test } from 'vitest'

test('the percent of a section is the same as the percent of a statement', () => {
    const db = new DatabaseSync(':memory:')
    const parts = [0, 1, -1, 5, 1005, -3333, 12.5, -0.125, 9_007_199_254_740_991, null]
    const wholes = [1, -3, 8, 200, 1.5, -7777, 100_000_000, 0, null]
    const cases = parts.flatMap(part =>
        wholes.flatMap(whole => [0, 2, 3].map(scale => ({ part, whole, scale })))
    )
    for (const { part, whole, scale } of cases) {
        const { text, values } = plainStatement(
            statement(
                [{ name: alias('v'), rows: rowsSql`SELECT 1 AS ${alias('one')}` }],
                sql`SELECT ${percent(sql`${part}`, sql`${whole}`, scale)} AS found FROM ${alias('v')}`
            )
        )
        const whole64 = values.map(value =>
            Number.isInteger(value) ? BigInt(Number(value)) : value
        )
        const statementOf = db.prepare(text)
        statementOf.setReadBigInts(true)
        const { found } = statementOf.get(...(whole64 as (bigint | string | null)[])) as {
            found: bigint | number | null
        }
        if (typeof found === 'bigint' && !Number.isSafeInteger(Number(found))) {
            expect(() => percentOfSection(part, whole, scale)).toThrow('amount_too_large')
            continue
        }
        const wanted = found === null ? null : Number(found)
        const got = percentOfSection(part, whole, scale)
        expect({ part, whole, scale, got }).toEqual({ part, whole, scale, got: wanted })
    }
})
