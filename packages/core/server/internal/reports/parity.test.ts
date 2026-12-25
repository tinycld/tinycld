// A report run through its route, as three readers on a real server, gives what the engine gives on the rows that the sync
// gives to the same reader. So the rules of a report are those of each other screen. The definitions are the recorded ones of
// one fixture that all areas have (`docs/v1/reports-baseline.md`), and some of our own for the values that a rule hides.
import { readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import {
    fillZoo,
    type RecordedCase,
    type RecordedFile,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { type Answer, post } from '@tinycld/core/server/internal/reports/testing/route-world'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const FIXTURE = 'fixture'
const AREAS = ['flat', 'groups', 'formulas', 'pivot', 'layout', 'nest'] as const
const READERS = ['ann', 'bob', 'carol'] as const
type Reader = (typeof READERS)[number]

// The rules of the recorded app, and a rule on the field `cost`, which the recording does not have
const SCHEMA = `
import {
    and, bool, collection, date, defineSchema, eq, exists, int, lt, or, relation, text, user,
} from '@ferrobase/client/schema'

const keepers = collection({
    fields: { animal: relation('animals'), user: relation('users') },
    rules: { read: row => eq(row.user, user.id) },
})
const isKept = animal => exists(keepers, keeper => and(eq(keeper.animal, animal), eq(keeper.user, user.id)))

export default defineSchema({
    keepers,
    animals: collection({
        fields: {
            active: bool(), born: date(), fee: int(), fee_currency: text(), name: text(), owner: relation('users'),
            price: int(), secret: text(), site: relation('sites'), species: text(), vault: relation('vault'), weight: int(),
        },
        rules: { read: row => or(eq(row.owner, user.id), isKept(row.id)) },
    }),
    feedings: collection({
        fields: {
            animal: relation('animals'), cost: int(), currency: text(), due: text(), fed: date(), grams: int(), note: text(),
        },
        fieldRules: { cost: { read: row => lt(row.grams, 400) } },
        rules: { read: row => isKept(row.animal) },
    }),
    sites: collection({ fields: { name: text(), region: text() }, rules: { read: () => eq(user.role, 'member') } }),
    // No rule, so nobody reads it
    vault: collection({ fields: { animal: relation('animals'), name: text() } }),
})
`

const serverOf = (sources: unknown) => `
import { routes } from 'ferrobase:server'
import { provideReportSource } from '@tinycld/core/server/reports/registry'

const functions = {
    'zoo.animals': { currency: async () => 'USD' },
    'zoo.feedings': { fiscalStartMonth: async () => 1 },
}
for (const source of ${JSON.stringify(sources)}) provideReportSource({ routes }, { ...source, ...functions[source.key] })

routes.post('/fill', async (request, ctx) => {
    const { collection, records } = await request.json()
    await ctx.admin.db.transaction(async tx => {
        for (const { id, ...values } of records) {
            if (await tx.get(collection, id)) await tx.update(collection, id, values)
            else await tx.create(collection, { id, ...values })
        }
    })
    return new Response(null, { status: 204 })
})
`

const HOOKS = { 'zoo.animals': { currency: 'USD' }, 'zoo.feedings': { fiscalStartMonth: 1 } }

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i === path.length - 1 ? { field: name } : { link: name })),
})
const report = (source: string, columns: object[], rest: object = {}) => ({
    version: 4,
    source: `zoo.${source}`,
    columns,
    ...rest,
})
const cost = { id: 'cost', ...field('cost'), aggregate: 'sum' }

/** Each reads something that a rule hides from one of the readers. */
const OWN: Record<string, unknown> = {
    'links to a hidden record': report('animals', [
        { id: 'name', ...field('name') },
        { id: 'vault', ...field('vault', 'name') },
        { id: 'site', ...field('site', 'name') },
        { id: 'owner', ...field('owner', 'name') },
        { id: 'price', ...field('price'), aggregate: 'sum' },
    ]),
    'a field that a rule hides': report(
        'feedings',
        [{ id: 'species', ...field('animal', 'species') }, { id: 'note', ...field('note') }, cost],
        { groups: [{ id: 'bySpecies', col: 'species', open: true }], sort: [{ col: 'cost' }] }
    ),
    'a filter on a field that a rule hides': report(
        'feedings',
        [{ id: 'note', ...field('note') }, cost],
        { filter: { op: 'gt', args: [field('cost'), { value: 100 }] } }
    ),
    'a lookup in hidden rows': report('keepers', [
        { id: 'animal', path: [{ link: 'animal' }] },
        {
            id: 'fed',
            formula: {
                op: 'lookup',
                source: 'zoo.feedings',
                where: {
                    op: 'eq',
                    args: [{ path: [{ link: 'animal' }] }, { outer: [{ link: 'animal' }] }],
                },
                value: field('grams'),
                pick: 'sum',
            },
        },
    ]),
    'a condition on linked rows': report('sites', [{ id: 'name', ...field('name') }], {
        filter: { op: 'exists', link: [{ link: 'animals' }] },
    }),
}

/** The ids of the recording, as ids of this server. A formula and a cursor can name one. */
function withNewIds(area: string, ids: ReadonlyMap<string, string>): RecordedFile {
    const text = readFileSync(join(import.meta.dirname, 'corpus', `${area}.json`), 'utf8')
    return JSON.parse(text.replace(/\b[a-z0-9]{15}\b/g, id => ids.get(id) ?? id))
}

function recordsOf(file: RecordedFile, collection: string): Row[] {
    const { rows: found = [] } = file.collections[collection] ?? {}
    return found.map(n => {
        const [keys = -1, ...values] = file.records[n] ?? []
        const names = file.keys[Number(keys)] ?? []
        return Object.fromEntries(names.map((name, i) => [name, values[i]])) as Row
    })
}

const nameOf = (address: string) => (address === 'users' ? address : address.replace('/', '_'))
const PRIVATE = ['zoo/animals', 'zoo/feedings', 'zoo/keepers', 'zoo/sites', 'zoo/vault']
const COLLECTIONS = ['users', ...PRIVATE]
const VAULT_NAME = 'name of a vault'
const SECRET = 'text of no source'

/** What one reader sees: the engine runs on a database with these rows. */
interface Sight {
    client: SignedInClient
    visible: Record<string, string[]>
    database: DatabaseSync
}

class Parity {
    readonly #asked = new Map<string, Promise<{ given: Answer; wanted: RunResult; text: string }>>()

    constructor(
        readonly files: Record<string, RecordedFile>,
        readonly readers: Record<Reader, Sight>,
        readonly all: Record<string, Row[]>
    ) {}

    /** The rows of the collections that the reader does not see, as their ids. */
    hiddenFrom(reader: Reader): string[] {
        const { visible } = this.readers[reader]
        return PRIVATE.flatMap(address => {
            const seen = new Set(visible[address])
            return (this.all[address] ?? []).map(({ id }) => String(id)).filter(id => !seen.has(id))
        })
    }

    async #run(reader: Reader, spec: unknown, one?: RecordedCase, cursors?: [string?, string?]) {
        const { client, database, visible } = this.readers[reader]
        const { params = {}, options = {} } = one ?? {}
        const asked = { today: '2026-12-15', ...options }
        const body = { spec, params, options: { ...asked, cursor: cursors?.[0] } }
        const { status, body: given, text } = await post(client, 'zoo/reports/run', body)
        expect(status, text).toBe(200)
        const sources = buildSources(this.#sources(), null)
        const loaded = loadSpec(spec, sources.sources)
        if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
        const wanted = await runReport({
            spec: loaded.spec,
            params,
            options: { ...asked, cursor: cursors?.[1] },
            reader: { query: {} } as ReportReader,
            reading: nodeRead(database, visible),
            sources,
        })
        return { given, wanted, text }
    }

    #sources() {
        const file = this.files.flat
        if (!file) throw new Error('there is no area flat')
        return zooSources(file, FIXTURE, HOOKS)
    }

    own = (reader: Reader, name: string) => this.#run(reader, OWN[name])

    /** The answers for a case, or nothing when the page before it is the last one of this reader. */
    async recorded(area: string, reader: Reader, one: RecordedCase) {
        const file = this.files[area]
        const {
            cursor,
            fixture: _,
            name,
            hooks: _hooks,
            result: _result,
            user: _user,
            ...asked
        } = one
        let pages: [string?, string?] | undefined
        if (cursor && 'case' in cursor) {
            const before = file?.cases.find(other => other.name === cursor.case)
            if (!before || cursor.area !== area) throw new Error(`${name} has no case before it`)
            const answers = await this.recorded(area, reader, before)
            const next = answers?.wanted.page?.next
            if (!next) return
            pages = [answers.given.page?.next, next]
        }
        const key = JSON.stringify([area, reader, asked, pages])
        const known = this.#asked.get(key) ?? this.#run(reader, file?.specs[one.spec], one, pages)
        this.#asked.set(key, known)
        return known
    }
}

/** The server also names what the rules read, and `routes.test.ts` has the topics. */
const withoutTopics = ({ topics: _, ...result }: Answer | RunResult) =>
    JSON.parse(JSON.stringify(result))

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let parity: Parity

/** The first two pages of each definition: a call takes about 60 ms, and the corpus test has the other pages. */
function casesOf(area: string): RecordedCase[] {
    // The corpus test has the runs that are refused: they have no rows to compare
    const cases = withNewIds(area, new Map()).cases.filter(
        ({ fixture, refusal }) => fixture === FIXTURE && !refusal
    )
    const isFirst = new Set(cases.filter(({ cursor }) => !cursor).map(({ name }) => name))
    return cases.filter(({ cursor }) => !cursor || ('case' in cursor && isFirst.has(cursor.case)))
}

beforeAll(async () => {
    const source = withNewIds('flat', new Map())
    const files = {
        'manifest.ts': `
            import { defineManifest } from '@ferrobase/client/manifest'
            export default defineManifest({
                name: 'zoo', version: '1.0.0', description: 'Zoo',
                peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
            })`,
        'schema.ts': SCHEMA,
        'server/index.ts': serverOf(zooSources(source, FIXTURE, {})),
    }
    app = makeScratchApp(files)
    renameSync(join(app.dir, 'packages/widgets'), join(app.dir, 'packages/zoo'))
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'zoo', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)

    const people: Record<string, SignedInClient> = {
        ann: await clients.signIn('member'),
        bob: await clients.signIn('member'),
        carol: await clients.signIn('guest'),
        drill_owner: await clients.signIn('admin'),
    }
    const ids = new Map<string, string>()
    for (const address of COLLECTIONS) {
        for (const { id, name } of recordsOf(source, nameOf(address))) {
            const person = address === 'users' ? people[String(name)] : undefined
            ids.set(String(id), person?.id ?? newId())
        }
    }
    const recorded = Object.fromEntries(AREAS.map(area => [area, withNewIds(area, ids)]))
    const { drill_owner: admin } = people
    if (!admin || !recorded.flat) throw new Error('nobody can fill the server')
    const all: Record<string, Row[]> = { users: await rows(admin, 'users') }
    for (const address of PRIVATE) {
        const { fields = {} } = recorded.flat.collections[nameOf(address)] ?? {}
        const isLink = (key: string) => fields[key]?.startsWith('relation')
        all[address] = recordsOf(recorded.flat, nameOf(address)).map(row => {
            const values = Object.entries(row).map(([key, value]) => {
                return [key, isLink(key) && value === '' ? null : value]
            })
            return {
                ...Object.fromEntries(values),
                ...(address === 'zoo/vault' && { name: `${VAULT_NAME} ${row.name}` }),
                ...(address === 'zoo/animals' && { secret: SECRET }),
            }
        })
    }
    const fill = async (address: string, records: Row[]) => {
        const { status, text } = await post(admin, 'zoo/fill', { collection: address, records })
        if (status !== 204) throw new Error(text)
    }
    // A vault and its animal name each other
    await fill(
        'zoo/vault',
        (all['zoo/vault'] ?? []).map(row => ({ ...row, animal: null }))
    )
    for (const address of [
        'zoo/sites',
        'zoo/animals',
        'zoo/feedings',
        'zoo/keepers',
        'zoo/vault',
    ]) {
        await fill(address, all[address] ?? [])
    }

    const sightOf = async (name: Reader): Promise<Sight> => {
        const client = people[name]
        if (!client) throw new Error(`there is no ${name}`)
        const found = await Promise.all(
            COLLECTIONS.map(async address => [address, await rows(client, address)] as const)
        )
        const seen = Object.fromEntries(found)
        const costs = new Map((seen['zoo/feedings'] ?? []).map(({ id, cost }) => [id, cost]))
        const file = databaseFile(all, row => ({ ...row, cost: costs.get(row.id) ?? null }))
        const database = new DatabaseSync(':memory:')
        fillZoo(database, file, FIXTURE)
        const visible = found.map(([address, own]) => [address, own.map(({ id }) => String(id))])
        return { client, database, visible: Object.fromEntries(visible) }
    }
    const readers = {
        ann: await sightOf('ann'),
        bob: await sightOf('bob'),
        carol: await sightOf('carol'),
    }
    parity = new Parity(recorded, readers, all)

    /** The rows of the server in the form that `fillZoo` reads. */
    function databaseFile(tables: Record<string, Row[]>, feeding: (row: Row) => Row): RecordedFile {
        const file: RecordedFile = structuredClone(source)
        for (const address of COLLECTIONS) {
            const collection = file.collections[nameOf(address)]
            if (!collection) continue
            const keys = Object.keys(collection.fields)
            const names = file.keys.push(keys) - 1
            collection.rows = (tables[address] ?? []).map(row => {
                const values = address === 'zoo/feedings' ? feeding(row) : row
                return file.records.push([names, ...keys.map(key => values[key] ?? null)]) - 1
            })
        }
        return file
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

test('each reader sees other rows, and nobody sees a vault', () => {
    const counts = READERS.map(reader =>
        PRIVATE.map(name => parity.readers[reader].visible[name]?.length)
    )
    expect(new Set(counts.map(String)).size).toBe(READERS.length)
    expect(counts.map(count => count.at(-1))).toEqual([0, 0, 0])
    // Only a member sees the sites
    expect(counts.map(count => count.at(-2))).toEqual([2, 2, 0])
    expect(counts.flat().filter(count => (count ?? 0) > 0).length).toBeGreaterThan(8)
})

describe.each(READERS)('%s', reader => {
    test.each(AREAS)('the recorded definitions of %s', async area => {
        let ran = 0
        for (const { name } of casesOf(area)) {
            const one = parity.files[area]?.cases.find(other => other.name === name)
            const answers = one && (await parity.recorded(area, reader, one))
            if (!answers) continue
            ran += 1
            expect(withoutTopics(answers.given), name).toEqual(withoutTopics(answers.wanted))
            expect(answers.given.topics).toEqual(expect.arrayContaining(answers.wanted.topics))
            // The request itself can name a group
            const asked = JSON.stringify([one.params, one.options])
            const isShown = (id: string) => answers.text.includes(id) && !asked.includes(id)
            expect(parity.hiddenFrom(reader).filter(isShown), name).toEqual([])
        }
        expect(ran).toBeGreaterThan(1)
    })

    test.each(Object.keys(OWN))('%s', async name => {
        const { given, wanted, text } = await parity.own(reader, name)
        expect(withoutTopics(given)).toEqual(withoutTopics(wanted))
        expect(text).not.toContain(VAULT_NAME)
        expect(text).not.toContain(SECRET)
        expect(parity.hiddenFrom(reader).filter(id => text.includes(id))).toEqual([])
    })
})

test('the rule on a field hides some amounts and not all of them', async () => {
    const { given } = await parity.own('ann', 'a field that a rule hides')
    const amounts = given.rows
        ?.filter(({ kind }) => kind === 'detail')
        .map(({ cells }) => cells.cost)
    expect(amounts).toContain(null)
    expect(amounts?.some(amount => amount !== null)).toBe(true)
})
