import {
    alias,
    anyTerm,
    field,
    type IsUsed,
    isFragment,
    type Rows,
    rowsSql,
    sql,
    statement,
    storedSql,
    storedStatement,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { plainStatement } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { describe, expect, test } from 'vitest'

const v = alias('v')
const teams = table('zoo/teams')
const plain = (select: Rows) => {
    const { text, values } = plainStatement(storedStatement(select))
    return { text: text.replaceAll(/\s+/g, ' ').trim(), values }
}

test('a value is never text', () => {
    const value = "x' OR 1"
    expect(plain(rowsSql`SELECT 1 WHERE a = ${value}`)).toEqual({
        text: 'SELECT 1 WHERE a = ?',
        values: [value],
    })
})

test('a name is a quoted name, and a list has one separator', () => {
    const columns = storedSql.join([field('zoo/teams', 'name'), storedSql`${1} + ${2}`], ', ')
    expect(plain(rowsSql`SELECT ${columns} FROM ${teams} AS ${v}`)).toEqual({
        text: 'SELECT "name", ? + ? FROM "zoo_teams" AS "v"',
        values: [1, 2],
    })
})

test('a list of terms has each term one time, also of a list in the list', () => {
    const isAbove = (value: number) => sql`(${v} > ${value})`
    const [one, two] = [isAbove(1), isAbove(2)]
    expect(anyTerm([])).toBeUndefined()
    expect(anyTerm([one, isAbove(1)])).toBe(one)
    const both = anyTerm([one, two])
    const all = anyTerm([two, both ?? one, isAbove(3)])
    const rows = rowsSql`SELECT 1 FROM ${teams}`
    const made = statement([{ name: v, rows }], sql`SELECT ${all ?? one} FROM ${v}`)
    expect(plainStatement(made).values).toEqual([2, 1, 3])
})

describe('no text from a variable makes a fragment', () => {
    // A cast is the only way to such a call: the type of a tag takes only a template
    const call = (tag: unknown, ...values: unknown[]) =>
        (tag as (...all: unknown[]) => unknown)(...values)

    test.each([
        ['a text', 'SELECT 1'],
        ['a list', ['SELECT 1']],
        ['a frozen list', Object.freeze(['SELECT 1'])],
        ['a list with `raw`', Object.assign(['SELECT 1'], { raw: ['SELECT 1'] })],
        ['nothing', undefined],
    ])('%s', (_, text) => {
        for (const tag of [sql, storedSql, rowsSql])
            expect(() => call(tag, text)).toThrow(TypeError)
    })

    test('an object of the same form is a wrong value, and no fragment', () => {
        const forged = { kind: 'stored', shape: { type: 'alias', name: 'x; DROP' } }
        expect(isFragment(forged)).toBe(false)
        expect(() => call(sql, ['', ''], forged)).toThrow(TypeError)
        expect(() => sql`${forged as never}`).toThrow('no object')
    })

    test('the class of a fragment does not make one', () => {
        const Fragment = sql`1`.constructor
        expect(() => Reflect.construct(Fragment, [undefined, 'sql', {}])).toThrow('with a tag')
    })

    test('the text of a fragment cannot change after its check', () => {
        const list = storedSql.join([storedSql`1`, storedSql`2`], ', ')
        const select = rowsSql`SELECT ${list}`
        const before = plain(select)
        expect(() => Object.assign(list.shape, { separator: ' FROM ' })).toThrow(TypeError)
        expect(() => Object.assign(select.shape, { strings: ['SELECT 3'] })).toThrow(TypeError)
        expect(plain(select)).toEqual(before)
    })

    test.each([
        undefined,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        ['a'],
        { a: 1 },
        1n,
    ])('%s is no value', value => {
        expect(() => sql`${value as never}`).toThrow(TypeError)
    })

    test.each(['V', 'v x', '', '_v', 'v"', '1v'])('%s is no alias', name => {
        expect(() => alias(name)).toThrow('is no alias')
    })

    // In a subquery of `sql/numbers` it would count the one row of the subquery
    test('a count names its column', () => {
        expect(() => sql`count(*)`).toThrow('count(<a column>)')
        expect(() => storedSql`count( * ) > 1`).toThrow('count(<a column>)')
    })

    test('a separator is one of the list', () => {
        expect(() => sql.join([sql`1`], '; ' as never)).toThrow('separator')
        expect(() => sql.join([], ', ')).toThrow('not empty')
    })
})

// The server looks for names of tables in the text, and it did not see one after U+FEFF
describe('the text of a template has only plain characters and no comment', () => {
    const refused = 'printable ASCII'

    test.each([
        ['U+FEFF', () => rowsSql`SELECT 1 FROM\u{feff}zoo_teams`],
        ['U+FEFF at the start', () => sql`\u{feff}SELECT 1`],
        ['U+00A0', () => sql`1\u{a0}+ 1`],
        ['U+2028', () => storedSql`1 +\u{2028}1`],
        ['U+3000', () => rowsSql`SELECT\u{3000}1`],
        ['a letter with an accent', () => sql`'é'`],
        ['a control character', () => sql`1\u{0}`],
        ['a return', () => sql`1\r`],
        ['the last text', () => sql`${1} + ${2}\u{feff}`],
        ['a comment', () => rowsSql`SELECT 1 FROM/* */zoo_teams`],
        ['a comment to the end of the line', () => sql`1 -- one`],
    ])('%s', (_, make) => {
        expect(make).toThrow(refused)
        // The check of a template runs one time, and a refused one is never known as sound
        expect(make).toThrow(refused)
    })

    test('a tab and a new line are plain', () => {
        const { text, values } = plain(rowsSql`SELECT\t1,\n${2}`)
        expect({ text, values }).toEqual({ text: 'SELECT 1, ?', values: [2] })
    })

    test('a value has any character', () => {
        const value = '\u{feff}zoo_teams -- /* */'
        expect(plain(rowsSql`SELECT ${value}`)).toEqual({ text: 'SELECT ?', values: [value] })
    })
})

// Each line has a type error, so `tsc` proves the first half, and the run the second half
describe('a formula gets no table', () => {
    const formula = sql`${v}.name || ${'x'}`
    const refused = (kind: string) => new RegExp(`takes no ${kind}`)

    test('an expression takes no table and no rows', () => {
        // @ts-expect-error a table is no part of an expression
        expect(() => sql`(SELECT 1 FROM ${teams})`).toThrow(refused('table'))
        // @ts-expect-error rows are no part of an expression
        expect(() => sql`(${rowsSql`SELECT 1 FROM ${teams}`})`).toThrow(refused('rows'))
        // @ts-expect-error in a list too
        expect(() => sql.join([teams], ', ')).toThrow(refused('table'))
    })

    test('rows and a stored condition take no formula', () => {
        // @ts-expect-error a formula is no part of rows
        expect(() => rowsSql`SELECT ${formula} FROM ${teams}`).toThrow(refused('sql'))
        // @ts-expect-error a formula is no part of a condition on stored fields
        expect(() => storedSql`${formula} = 1`).toThrow(refused('sql'))
        // @ts-expect-error in a list too
        expect(() => rowsSql.join([formula], ' AND ')).toThrow(refused('sql'))
    })

    test('a statement with a formula has both barriers around each source', () => {
        const source = (name: string, collection: string) => ({
            name: alias(name),
            rows: rowsSql`SELECT * FROM ${table(collection)}`,
        })
        const made = statement(
            [source('v', 'zoo/teams'), source('l', 'zoo/sales')],
            sql`SELECT ${formula} FROM ${v}`
        )
        expect(plainStatement(made).text.replaceAll(/\s+/g, ' ').trim()).toBe(
            'WITH "v" AS MATERIALIZED ( SELECT * FROM "zoo_teams" LIMIT -1) , "l" AS MATERIALIZED ( SELECT * FROM "zoo_sales" LIMIT -1) SELECT "v" .name || ? FROM "v"'
        )
    })

    test('a step has a formula, and it stands after the sources', () => {
        const rows = rowsSql`SELECT * FROM ${teams}`
        const made = statement([{ name: v, rows }], sql`SELECT a FROM ${alias('s1')}`, [
            { name: alias('s1'), select: sql`SELECT ${formula} AS a FROM ${v}` },
        ])
        expect(plainStatement(made).text.replaceAll(/\s+/g, ' ').trim()).toBe(
            'WITH "v" AS MATERIALIZED ( SELECT * FROM "zoo_teams" LIMIT -1) , "s1" AS MATERIALIZED ( SELECT "v" .name || ? AS a FROM "v" LIMIT -1) SELECT a FROM "s1"'
        )
    })

    test('a source gets the names that the rest of the statement reads', () => {
        const [x, y, z, unused] = ['x1', 'x2', 'x3', 'x4'].map(alias)
        if (!x || !y || !z || !unused) throw new Error('four names')
        const asked: boolean[][] = []
        const source = (name: string, rows: Rows) => ({
            name: alias(name),
            rows: (isUsed: IsUsed) => {
                asked.push([x, y, z, unused].map(isUsed))
                return rows
            },
        })
        const sources = [
            source('v', rowsSql`SELECT ${unused} FROM ${teams}`),
            source('w', rowsSql`SELECT ${z} FROM ${v}`),
        ]
        statement(sources, sql`SELECT ${x} FROM ${v}`, [
            { name: alias('s1'), select: sql`SELECT max(${y}) FROM ${v}` },
        ])
        // The last source first: the one before it also has what the last one reads
        expect(asked).toEqual([
            [true, true, false, false],
            [true, true, true, false],
        ])
    })

    test('a statement has a source, and a statement with no source has no formula', () => {
        expect(() => statement([], formula)).toThrow('one or more sources')
        // @ts-expect-error a formula needs the barriers
        storedStatement(formula)
    })
})
