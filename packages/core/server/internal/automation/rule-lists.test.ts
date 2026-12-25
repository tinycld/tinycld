// The lists of the rules must come from an index that has all their fields. Else SQLite reads each row that matches, and
// the texts of a rule are the choice of a person. The SQL has the form that Ferrobase makes for `db.aggregate`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'

const MIGRATIONS = join(import.meta.dirname, '../../../migrations')

/** Only the table of the rules, with its indexes. */
function rulesTable() {
    const database = new DatabaseSync(':memory:')
    const files = readdirSync(MIGRATIONS).filter(name => name.endsWith('.sql'))
    for (const file of files.sort()) {
        const [, rest = ''] = readFileSync(join(MIGRATIONS, file), 'utf8').split('-- up')
        const [up = ''] = rest.split('-- down')
        for (const statement of up.split(/;\s*\n/)) {
            const isOfRules = /"(ix_)?core_rules[":]/.test(statement)
            if (isOfRules && !statement.includes('TRIGGER')) database.exec(statement)
        }
    }
    return database
}

const kindOf = (value: string) =>
    `(CASE typeof(${value}) WHEN 'integer' THEN 'n' WHEN 'real' THEN 'n' WHEN 'null' THEN NULL ELSE typeof(${value}) END)`
const compare = (field: string, op: string, value = '?') =>
    `(${kindOf(`r."${field}"`)} = ${kindOf(value)} AND r."${field}" COLLATE BINARY ${op} ${value} COLLATE BINARY)`
const compareNumber = (field: string, op: string) =>
    compare(field, op, `(CASE WHEN typeof(r."${field}") = 'real' THEN ? ELSE ? END)`)
const and = (...parts: string[]) => `(${parts.join(' AND ')})`

const IDS = and(compare('id', '>='), compare('id', '<='))
const OWNERS = `(${kindOf('r."owner"')} = 'text' AND r."owner" COLLATE BINARY IN (?, ?))`
const DUE = and(
    compare('enabled', '='),
    compareNumber('next_run_at', '<='),
    compare('id', '>'),
    IDS
)
const OF_TRIGGER = and(compare('trigger_ref', '='), compare('enabled', '='))
const OF_SCOPE = and(OF_TRIGGER, compare('scope', '='))

const ON_OF_PERSON = and(compare('owner', '='), compare('scope', '='), compare('enabled', '='), IDS)

const count = (where: string) =>
    `SELECT COUNT(*), MIN(r."id" COLLATE BINARY), MAX(r."id" COLLATE BINARY) FROM "core_rules" AS r WHERE (1) AND (${where})`
const groups = (by: string, where: string, fields: readonly string[]) => {
    const measures = ['COUNT(*)', ...fields.map(field => `MIN(r."${field}")`)].join(', ')
    const key = `r."${by}" COLLATE BINARY`
    return `SELECT r."${by}", ${measures} FROM "core_rules" AS r WHERE (1) AND (${where}) GROUP BY ${key} ORDER BY ${key} ASC NULLS FIRST LIMIT ?`
}
const HEAD = ['scope', 'owner', 'position', 'size']

test.each([
    ['the number of the due rules', count(DUE)],
    ['the ids of the due rules', groups('id', DUE, [])],
    ['the heads of the due rules', groups('id', DUE, ['scope', 'owner', 'size'])],
    ['the number of the rules of a trigger', groups('scope', OF_TRIGGER, [])],
    ['the number of the rules of a scope', count(and(OF_SCOPE, IDS))],
    ['the ids of the rules of a scope', groups('id', and(OF_SCOPE, IDS), [])],
    ['the heads of the rules of a scope', groups('id', and(OF_SCOPE, IDS), HEAD)],
    ['the heads of the rules of some people', groups('id', and(OF_SCOPE, OWNERS), HEAD)],
    ['the number of the rules of a deleted person', count(ON_OF_PERSON)],
    ['the ids of the rules of a deleted person', groups('id', ON_OF_PERSON, [])],
])('an index has all fields for %s', (_, sql) => {
    const database = rulesTable()
    const plan = database.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()
    database.close()
    const reads = plan.map(({ detail }) => String(detail)).filter(text => /SEARCH|SCAN/.test(text))
    expect(reads).toEqual([expect.stringMatching(/^SEARCH r USING COVERING INDEX /)])
})
