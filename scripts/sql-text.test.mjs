import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sqlTextProblems } from './sql-text.mjs'

const problemsOf = text => sqlTextProblems('a.ts', text)

test('templates and lists of fragments have no problem', () => {
    const text = `
import { rowsSql, sql, storedSql } from './fragment'
const a = sql\`\${1} + \${storedSql\`x\`}\`
const b = sql.join([a, a], ', ')
const { rows: found } = reader
const c = join(source.rows)
const d = rows.map(count)
const e = count(rowsSql\`SELECT 1\`)
`
    assert.deepEqual(problemsOf(text), [])
})

for (const text of [
    'sql([text])',
    'read.sql(strings, 1)',
    'storedSql(strings)',
    'sql.call(null, strings)',
    'sql.apply(null, [strings])',
    'Reflect.apply(sql, null, [strings])',
    'const make = sql',
    'const make = read.sql',
    "import { sql as make } from './fragment'",
    'Object.assign([text], { raw: [text] }).raw',
    "strings['raw']",
    "read['sql'](strings)",
]) {
    test(`refused: ${text}`, () => {
        assert.match(problemsOf(text)[0], /^a\.ts:1: it (calls|gives|uses)/)
    })
}
