import { DatabaseSync } from 'node:sqlite'
import {
    alias,
    field,
    type Rows,
    rowsSql,
    type Stored,
    storedSql,
    storedStatement,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { selectEquals, selectIn } from '@tinycld/core/server/internal/reports/engine/sql/text'
import {
    nodeRead,
    plainStatement,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import {
    observed,
    planFaults,
    queryPlan,
} from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { beforeAll, describe, expect, test } from 'vitest'

// The form of the statements: a slow one has the correct answer, so no other test shows it. The tests of a whole run come
// with the compiler.

const KINDS = ['food', 'gift', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9']
const SCHEMA = `
    CREATE TABLE zoo_stalls (id TEXT PRIMARY KEY, name TEXT, kind TEXT) STRICT, WITHOUT ROWID;
    CREATE INDEX stalls_kind ON zoo_stalls (kind);
    CREATE TABLE zoo_sales (id TEXT PRIMARY KEY, name TEXT, stall TEXT, state TEXT) STRICT, WITHOUT ROWID;
    CREATE INDEX sales_stall ON zoo_sales (stall);
    CREATE INDEX sales_state ON zoo_sales (state);
    INSERT INTO zoo_stalls VALUES ('food', 'Food', 'food'), ('gifts', 'Gifts', 'gift'), ('empty', 'Empty', ''),
        ('null', 'Null', NULL);
    INSERT INTO zoo_sales VALUES ('S1', 'S1', 'food', 'food'), ('S2', 'S2', 'gifts', 'gift'),
        ('S3', 'S3', 'empty', ''), ('S4', 'S4', NULL, NULL), ('S5', 'S5', 'null', 'k2');
`

// 100 stalls and 5,000 sales: with a few rows, SQLite reads all of them
function addMany(db: DatabaseSync) {
    const stall = db.prepare('INSERT INTO zoo_stalls VALUES (?, ?, ?)')
    const sale = db.prepare('INSERT INTO zoo_sales VALUES (?, ?, ?, ?)')
    db.exec('BEGIN')
    for (let i = 0; i < 100; i++) stall.run(`stall${i}`, `Stall ${i}`, KINDS[i % 10] ?? null)
    for (let i = 0; i < 5000; i++)
        sale.run(`sale${i}`, `Sale ${i}`, `stall${Math.floor(i / 50)}`, KINDS[i % 10] ?? null)
    db.exec('COMMIT')
}

const sale = alias('s')
const stall = alias('k')
const kind = storedSql`${stall}.${field('zoo/stalls', 'kind')}`
const state = storedSql`${sale}.${field('zoo/sales', 'state')}`

const salesWhere = (condition: Stored): Rows => rowsSql`
    SELECT ${sale}.name FROM ${table('zoo/sales')} AS ${sale}
    LEFT JOIN ${table('zoo/stalls')} AS ${stall} ON ${stall}.id = ${sale}.stall
    WHERE ${condition} ORDER BY 1`

describe('a condition on a select', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
    const read = nodeRead(db)
    const names = async (condition: Stored) => {
        const found = await read.all<{ name: string }>(storedStatement(salesWhere(condition)), {
            timeoutMs: 1000,
        })
        return found.map(({ name }) => name)
    }

    test('is true for its option only', async () => {
        expect(await names(selectEquals(kind, 'food'))).toEqual(['S1'])
        expect(await names(selectIn(kind, ['food', 'gift', 'food']))).toEqual(['S1', 'S2'])
    })

    test('has the same value as its first test for a select with nothing in it', async () => {
        // `eq` is false there, and `in` is unknown
        expect(await names(storedSql`${selectEquals(kind, 'food')} IS 0`)).toEqual([
            'S2',
            'S3',
            'S4',
            'S5',
        ])
        expect(await names(storedSql`${selectIn(kind, ['food'])} IS 0`)).toEqual(['S2'])
        expect(await names(storedSql`${selectIn(kind, ['food'])} IS NULL`)).toEqual([
            'S3',
            'S4',
            'S5',
        ])
    })
})

describe.each(['no statistics', 'statistics'])('the plan with %s', statistics => {
    const db = new DatabaseSync(':memory:')
    beforeAll(() => {
        db.exec(SCHEMA)
        addMany(db)
        if (statistics === 'statistics') db.exec('ANALYZE')
    })
    const planOf = (condition: Stored) => queryPlan(db, storedStatement(salesWhere(condition)))

    test.each([
        ['one option', selectEquals(kind, 'food')],
        ['a list', selectIn(kind, ['food', 'gift'])],
    ])('starts at the linked rows for %s of a linked select', (_, condition) => {
        const plan = planOf(condition)
        expect(planFaults(plan, ['s', 'k'])).toEqual([])
        expect(plan).toContainEqual(expect.stringContaining('stalls_kind (kind=?)'))
        expect(plan).toContainEqual(expect.stringContaining('sales_stall (stall=?)'))
    })

    test('uses the index of a select of the row itself', () => {
        const plan = planOf(selectEquals(state, 'food'))
        expect(planFaults(plan, ['s'])).toEqual([])
        expect(plan).toContainEqual(expect.stringContaining('sales_state (state=?)'))
    })

    test('reads all rows without the second test', () => {
        const plan = planOf(storedSql`NULLIF(${kind}, '') IS ${'food'}`)
        expect(planFaults(plan, ['s'])).not.toEqual([])
    })
})

test('a statement has one text for each value, so SQLite prepares it one time', () => {
    const textOf = (option: string) =>
        plainStatement(storedStatement(salesWhere(selectEquals(kind, option)))).text
    expect(textOf('food')).toBe(textOf('gift'))
})

test('the reader sees only the visible rows, and a test sees each statement', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
    const { read, seen } = observed(nodeRead(db, { 'zoo/stalls': ['food'] }))
    const count = storedStatement(rowsSql`SELECT name FROM ${table('zoo/stalls')}`)
    expect(await read.all(count, { timeoutMs: 1000 })).toEqual([{ name: 'Food' }])
    expect(seen).toEqual([count])
    expect(read.collections()).toEqual(['zoo/stalls'])
})
