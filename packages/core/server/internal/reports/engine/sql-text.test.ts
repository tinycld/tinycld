// No text of a definition or of a request is in the text of a statement: it is a value beside it. A statement can come before
// the engine refuses a text, so this has the refused texts too.
import { DatabaseSync } from 'node:sqlite'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    labelledOptions,
    optionsPage,
} from '@tinycld/core/server/internal/reports/engine/run/options'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    nodeRead,
    plainStatement,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed, textProblems } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import {
    type Ask,
    ATTACKS,
    isRefusedIn,
    PLACES,
} from '@tinycld/core/server/internal/reports/testing/text-attack'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { resolveParams } from '@tinycld/core/shared/internal/reports/definition/params'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = `
    CREATE TABLE widgets_teams (id TEXT PRIMARY KEY, name TEXT) STRICT;
    CREATE TABLE widgets_orders (id TEXT PRIMARY KEY, title TEXT, amount INTEGER, team TEXT) STRICT;
    CREATE TABLE widgets_parts (id TEXT PRIMARY KEY, name TEXT, kind TEXT, branch TEXT) STRICT;
    INSERT INTO widgets_teams VALUES ('r', 'Red'), ('b', 'Blue');
    INSERT INTO widgets_orders VALUES ('1', 'Alpha', 100, 'r'), ('2', 'Beta', 200, 'b'), ('3', 'Delta', 40, 'b');
    INSERT INTO widgets_parts VALUES ('1', 'Axle', 'steel', 'north'), ('2', 'Bolt', 'steel', 'south');
`

const text = (key: string) => ({ key, label: key, type: 'text' as const })
const parts: ReportSource = {
    key: 'widgets.parts',
    label: 'Parts',
    reads: { collection: 'widgets/parts' },
    fields: ['name', 'kind', 'branch'].map(text),
    links: [],
}
const SOURCES: ReportSource[] = [
    parts,
    {
        ...parts,
        key: 'widgets.branch_parts',
        scope: ({ branch }) => [{ field: 'branch', equals: branch }],
    },
    {
        key: 'widgets.teams',
        label: 'Teams',
        reads: { collection: 'widgets/teams' },
        fields: [text('name')],
        links: [],
    },
    {
        key: 'widgets.orders',
        label: 'Orders',
        reads: { collection: 'widgets/orders' },
        fields: [
            text('title'),
            { key: 'amount', label: 'Amount', type: 'money', aggregates: ['sum'] },
        ],
        links: [
            {
                key: 'team',
                label: 'Team',
                target: 'widgets.teams',
                cardinality: 'toOne',
                field: 'team',
            },
        ],
        currency: async () => 'EUR',
    },
]
const sources = buildSources(SOURCES, null)
const shipped = new Map([
    [
        'widgets.of_team',
        [
            {
                id: 'team',
                type: 'choice' as const,
                optionsFrom: {
                    source: 'widgets.teams',
                    value: [{ field: 'id' }],
                    label: [{ field: 'name' }],
                },
            },
        ],
    ],
])

let db: DatabaseSync
beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
})
afterAll(() => db.close())

/** The statements that a request runs until its answer or its refusal. */
async function statementsOf({ route, body }: Ask) {
    const { read, seen } = observed(nodeRead(db))
    const loaded = loadSpec(body.spec, sources.sources, shipped)
    if ('refusal' in loaded) return { seen, isRefused: true }
    const { spec } = loaded
    const { params = {}, options = {}, query = {} } = body
    const reader = { query } as unknown as ReportReader
    const runOptions = async () => {
        const plan = spec.plan.options.get(body.param ?? '')
        if (!plan) throw new Refused('param', 'no such param')
        const facts = new RunFacts({
            plan: spec.plan,
            params: resolveParams(spec.plan.spec.params ?? [], params, {
                today: '2026-12-25',
                fiscalStart: 1,
            }),
            fiscalStart: 1,
            zone: { name: 'UTC', changes: [] },
            tables: sources.tables,
            reader,
            reading: read,
            limits: { timeoutMs: 5000 },
        })
        const { values } = body
        if (values) await labelledOptions(facts, plan, values)
        else await optionsPage(facts, plan, body)
    }
    const drillTargets = async () =>
        new Map([['widgets.of_team', { reportId: 'r1', title: 'Orders of a team' }]])
    try {
        if (route === 'param-options') await runOptions()
        else
            await runReport({ spec, params, options, reader, reading: read, sources, drillTargets })
        return { seen, isRefused: false }
    } catch (error) {
        // A statement that SQLite refuses is a fault, and no refusal of a text
        if (!(error instanceof RunRefused || error instanceof Refused)) throw error
        return { seen, isRefused: true }
    }
}

// It is no id: a definition refuses it in each place that refuses the attacks
const WORD = 'q7 marker'

// The order of the keys is that of `orders` in `text-attack`: the title and the id
const cursor = (value: string) => {
    const k = JSON.stringify([['title'], ['id']])
    return Buffer.from(JSON.stringify({ k, v: [value, value] })).toString('base64url')
}

test.each(PLACES)('$name is in no statement', async place => {
    const textsOf = async (value: string) => {
        const { seen, isRefused } = await statementsOf(place.ask(value, cursor))
        expect(isRefused, value).toBe(isRefusedIn(place, value))
        if (!isRefused) expect(seen.length).toBeGreaterThan(0)
        expect(seen.flatMap(textProblems)).toEqual([])
        return seen.map(statement => plainStatement(statement).text)
    }
    const texts = await textsOf(WORD)
    expect(texts.join()).not.toContain(WORD)
    // So no character of the text has an effect on the statement
    for (const [name, attack] of ATTACKS) {
        const isTooLong = attack.length > (place.most ?? attack.length)
        expect(await textsOf(attack), name).toEqual(isTooLong ? [] : texts)
    }
})
