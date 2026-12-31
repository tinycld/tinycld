import { DatabaseSync } from 'node:sqlite'
import {
    rowsSql,
    storedStatement,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { expect, test } from 'vitest'

// The test helper that sees the statements of a run. The tests of a whole run look at their form.

const SCHEMA = `
    CREATE TABLE zoo_stalls (id TEXT PRIMARY KEY, name TEXT, kind TEXT) STRICT, WITHOUT ROWID;
    INSERT INTO zoo_stalls VALUES ('food', 'Food', 'food'), ('gifts', 'Gifts', 'gift');
`

test('the reader sees only the visible rows, and a test sees each statement', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
    const { read, seen } = observed(nodeRead(db, { 'zoo/stalls': ['food'] }))
    const count = storedStatement(rowsSql`SELECT name FROM ${table('zoo/stalls')}`)
    expect(await read.all(count, { timeoutMs: 1000 })).toEqual([{ name: 'Food' }])
    expect(seen).toEqual([count])
    expect(read.collections()).toEqual(['zoo/stalls'])
})
