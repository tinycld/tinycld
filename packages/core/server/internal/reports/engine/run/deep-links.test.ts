import { DatabaseSync } from 'node:sqlite'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    isFragment,
    type Statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { expect, test } from 'vitest'

// Each link needs the ids from the link before it. The work must grow with the number of links, and not two times with each.

const text = (key: string) => ({ key, label: key, type: 'text' as const })
const sources = buildSources(
    [
        {
            key: 'zoo.pens',
            label: 'Pens',
            reads: { collection: 'zoo/pens' },
            fields: [text('kind'), text('name')],
            links: [
                {
                    key: 'up',
                    label: 'Up',
                    target: 'zoo.pens',
                    cardinality: 'toOne',
                    field: 'up',
                },
            ],
        },
    ],
    null
)

const equals = (field: string, value: string) => ({
    op: 'eq',
    args: [{ path: [{ field }] }, { value }],
})
const above = (depth: number): object =>
    depth === 0
        ? equals('name', 'n0')
        : { op: 'exists', link: [{ link: 'up' }], where: above(depth - 1) }

function statementsBefore(statement: Statement, found = new Set<Statement>()) {
    const visit = (shape: Statement['shape']) => {
        if (shape.type === 'table') {
            for (const { prior } of shape.priors) {
                if (found.has(prior.statement)) continue
                found.add(prior.statement)
                visit(prior.statement.shape)
            }
        }
        const textParts = shape.type === 'text' ? shape.parts : []
        const parts = shape.type === 'list' ? shape.items : textParts
        for (const part of parts) if (isFragment(part)) visit(part.shape)
    }
    visit(statement.shape)
    return found
}

async function run(rest: object) {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE zoo_pens (id TEXT PRIMARY KEY, kind TEXT, name TEXT, up TEXT)')
    const add = db.prepare('INSERT INTO zoo_pens VALUES (?, ?, ?, ?)')
    for (let i = 0; i < 20; i++) add.run(`p${i}`, 'a', `n${i}`, i === 0 ? null : `p${i - 1}`)
    const loaded = loadSpec(
        { version: 4, source: 'zoo.pens', noTotal: true, ...rest },
        sources.sources
    )
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const { read, seen } = observed(nodeRead(db))
    const { rows } = await runReport({
        spec: loaded.spec,
        params: {},
        options: {},
        reader: { query: {} } as ReportReader,
        reading: read,
        sources,
    })
    return {
        names: rows.map(({ cells }) => cells.name),
        before: seen.map(statement => statementsBefore(statement).size),
    }
}

const name = { id: 'name', path: [{ field: 'name' }] }

test('conditions on links, one inside the other', async () => {
    const { names, before } = await run({
        columns: [name],
        filter: { op: 'and', args: [equals('kind', 'a'), above(10)] },
    })
    expect(names).toEqual(['n10'])
    expect(Math.max(...before)).toBeGreaterThan(0)
    expect(Math.max(...before)).toBeLessThanOrEqual(3 * 10)
})

test('a path of four links', async () => {
    const path = [...Array(4).fill({ link: 'up' }), { field: 'name' }]
    const { names, before } = await run({
        columns: [name, { id: 'far', path }],
        filter: { op: 'and', args: [equals('kind', 'a'), equals('name', 'n9')] },
    })
    expect(names).toEqual(['n9'])
    expect(Math.max(...before)).toBe(4)
})
