import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sqlTextProblems } from './sql-text.mjs'

const REPORTS = 'packages/core/server/internal/reports'
const FRAGMENT = '@tinycld/core/server/internal/reports/engine/sql/fragment'
const problemsOf = (text, file = 'engine/a.ts') => sqlTextProblems(`${REPORTS}/${file}`, text)

test('templates and lists of fragments have no problem', () => {
    const text = `
import { rowsSql, sql, storedSql } from '${FRAGMENT}'
import type { Fragment, User } from 'ferrobase:server'
const a = sql\`\${1} + \${storedSql\`x\`}\`
const b = sql.join([a, a], ', ')
const { rows: found } = reader
const c = join(source.rows)
const d = rows.map(count)
const e = count(rowsSql\`SELECT 1\`)
const f = read.all(statement([source], a), options)
const g = names[key]
const h = { kind: 'sql', of: 'raw' }
`
    assert.deepEqual(problemsOf(text), [])
})

test('a read of the server goes only to the adapter', () => {
    const module = '@tinycld/core/server/internal/reports/engine/server-read'
    const run = (body, name = '{ serverRead }') =>
        `import ${name} from '${module}'; const run = db => db.read(${body})`
    assert.deepEqual(problemsOf(run('read => runWith(serverRead(read), definition)')), [])
    assert.deepEqual(problemsOf(run('async one => { return go(serverRead(one)) }')), [])
    assert.deepEqual(problemsOf(run('read => to(read)', '{ serverRead as to }')), [])
    assert.deepEqual(problemsOf(run('() => 1')), [])
    // The read of the engine takes only statements
    assert.deepEqual(problemsOf('const rows = run.read.all(statement, options)'), [])
    // Only the import makes the name `serverRead` the adapter
    const local = 'const serverRead = one => one[key](text); db.read(read => serverRead(read))'
    assert.match(problemsOf(local)[0], /it uses `read`/)
    for (const body of [
        'read => read.all`SELECT 1`',
        'read => read.all(text)',
        'read => read.join(items, text)',
        'read => read[key](text)',
        'read => { const other = read; return other[key](text) }',
        'read => go(read)',
        'read => go({ read })',
        '({ join }) => join(items, text)',
        '(...reads) => reads[0].all(text)',
        'function () { return arguments[0].all(text) }',
        'callback',
    ]) {
        assert.match(problemsOf(run(body))[0] ?? body, /^\S+\/a\.ts:1: it (gives|uses)/, body)
    }
})

test('`read` of a db gets no other name', () => {
    for (const text of [
        'const { read } = reader.db',
        'const { read: open } = reader.db',
        "const { 'read': open } = reader.db",
        'const open = reader.db.read',
        'reader.db.read.call(reader.db, open)',
        "reader.db['read'](read => read.all(text))",
    ]) {
        assert.match(problemsOf(text)[0] ?? text, /^\S+\/a\.ts:1: it (gives|uses)/, text)
    }
})

for (const text of [
    'sql([text])',
    'read.sql(strings, 1)',
    'read.sql`SELECT 1`',
    'storedSql(strings)',
    'sql.call(null, strings)',
    'sql.apply(null, [strings])',
    'sql.join.call(null, items, text)',
    'const list = sql.join',
    'Reflect.apply(sql, null, [strings])',
    'const make = sql',
    'const make = read.sql',
    'const make = sql as any',
    'const { sql: make } = tags',
    'const { sql } = tags',
    'const tags = { sql }',
    'make = sql',
    '(sql)(strings)',
    'sql!(strings)',
    '[sql][0](strings)',
    'const make = a ? sql : storedSql',
    'const make = () => sql',
    'export { sql as make }',
    'export { sql }',
    'export default sql',
    `export { sql } from '${FRAGMENT}'`,
    `export * from '${FRAGMENT}'`,
    `import { sql as make } from '${FRAGMENT}'`,
    `import { 'sql' as make } from '${FRAGMENT}'`,
    `import * as tags from '${FRAGMENT}'`,
    `const tags = await import('${FRAGMENT}')`,
    'const tags = await import(path)',
    "import * as tags from './sql/fragment'",
    "import * as tags from './sql/fragment.ts'",
    'Object.assign([text], { raw: [text] }).raw',
    "strings['raw']",
    'strings[`raw`]',
    "read['sql'](strings)",
    "const { 'sql': make } = read",
]) {
    test(`refused: ${text}`, () => {
        assert.match(problemsOf(text)[0] ?? '', /^\S+\/a\.ts:1: it (gives|uses)/)
    })
}

test('the text of a template has only plain characters and no comment', () => {
    for (const text of [
        'const a = sql`SELECT 1 FROM\u{feff}zoo_teams`',
        'const a = sql`SELECT 1 FROM\\u{feff}zoo_teams`',
        `const a = rowsSql\`\${1}\u{a0}+ \${2}\``,
        `const a = storedSql\`\${1} + \${2}\\u2028\``,
        'const a = sql`1 -- one`',
        `const a = sql\`1 \${2} /* two */\``,
    ]) {
        assert.match(problemsOf(text)[0] ?? text, /a\.ts:1: the text of a template/, text)
    }
    assert.deepEqual(problemsOf(`const a = sql\`1\\t+\n\${'\u{feff} --'}\``), [])
})

test('each name has its places', () => {
    const template = 'const a = sql`1`'
    assert.deepEqual(problemsOf(template, 'engine/run/rows.ts'), [])
    assert.match(problemsOf(template, 'saved.ts')[0], /saved\.ts:1: it uses `sql`/)
    const adapter = 'const a = read.sql(shape.strings), b = read.join(items, separator)'
    assert.deepEqual(problemsOf(adapter, 'engine/server-read.ts'), [])
    assert.match(problemsOf(adapter, 'engine/other-read.ts')[0], /it uses `sql`/)
    const make = "export const sql = tagOf('sql', [])"
    assert.deepEqual(problemsOf(make, 'engine/sql/fragment.ts'), [])
    assert.match(problemsOf(make)[0], /it uses `sql`/)
})
