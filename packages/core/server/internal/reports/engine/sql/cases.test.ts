import { DatabaseSync } from 'node:sqlite'
import { ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { fiscalYear } from '@tinycld/core/server/internal/reports/engine/sql/days'
import { rowsSql, storedStatement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { divide, round } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { sqlCases } from '@tinycld/core/server/internal/reports/engine/testing/sql-cases'
import { expect, test } from 'vitest'

const db = new DatabaseSync(':memory:')
const read = nodeRead(db)
const options = { timeoutMs: 1000 }

test.each(sqlCases)('$name', async ({ statement, want }) => {
    const answer = read.all<{ value: unknown }>(statement, options)
    if (typeof want === 'object' && want !== null) await expect(answer).rejects.toMatchObject(want)
    else expect((await answer)[0]?.value).toBe(want)
})

test.each([-1, 1.5, 7])('%d is no scale', scale => {
    expect(() => divide(1, 2, scale)).toThrow('the scale')
    expect(() => round(1, scale)).toThrow('the scale')
})

test('13 is no month', () => {
    expect(() => fiscalYear('2026-01-01', 13)).toThrow('from 1 to 12')
})

test('an error has no text of SQLite, and its cause has', async () => {
    const wrong = storedStatement(rowsSql`SELECT nothing`)
    const error = await read.all(wrong, options).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(ReadFailure)
    expect(error).toMatchObject({
        code: 'failed',
        message: 'the report cannot be read: failed',
        cause: { message: expect.stringContaining('nothing') },
    })
})

test('a stream gives batches, and its error has a code of ours too', async () => {
    const count =
        storedStatement(rowsSql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n
        WHERE i < 1200) SELECT i FROM n`)
    const sizes: number[] = []
    const inBatches = { ...options, batch: 500 }
    for await (const batch of read.stream(count, inBatches)) sizes.push(batch.length)
    expect(sizes).toEqual([500, 500, 200])
    const large = storedStatement(rowsSql`SELECT 1 UNION ALL SELECT abs(-9223372036854775807 - 1)`)
    const failed = Array.fromAsync(read.stream(large, inBatches))
    await expect(failed).rejects.toMatchObject({ code: 'amount_too_large' })
})
