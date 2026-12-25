import { DatabaseSync } from 'node:sqlite'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    labelledOptions,
    type OptionsAsk,
    optionsPage,
} from '@tinycld/core/server/internal/reports/engine/run/options'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    nodeRead,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { resolveParams } from '@tinycld/core/shared/internal/reports/definition/params'
import { beforeAll, describe, expect, test } from 'vitest'

// The pages of the options of a param. The expected answers are those of the tests of the Go engine.

const SCHEMA = `
    CREATE TABLE zoo_sites (id TEXT PRIMARY KEY, name TEXT, region TEXT) STRICT;
    CREATE TABLE zoo_animals (id TEXT PRIMARY KEY, name TEXT, species TEXT, active INTEGER, weight INTEGER, price INTEGER,
        fee INTEGER, fee_currency TEXT, born TEXT, site TEXT, place INTEGER) STRICT;
    INSERT INTO zoo_sites VALUES ('n', 'North', 'north'), ('s', 'South', 'south'), ('x', 'Hidden', 'south');
    INSERT INTO zoo_animals VALUES
        ('kit', 'Kit', 'cat', 1, 4, 5000, 50, 'USD', NULL, NULL, 2),
        ('leo', 'Leo', 'lion', 1, 190, 500000, 300, 'USD', '2020-05-01', 'n', NULL),
        ('zed', 'Zed', 'zebra', 0, 300, 120000, 700, 'EUR', '2019-02-10', 's', 1),
        ('mo', 'Mo', 'monkey', 0, 9, 700, 300, 'EUR', '2021-01-01', 'n', 0);
`
const ANN: Visible = { 'zoo/animals': ['kit', 'leo', 'zed'], 'zoo/sites': ['n', 's'] }

const animals: ReportSource = {
    key: 'zoo.animals',
    label: 'Animals',
    reads: { collection: 'zoo/animals' },
    fields: [
        { key: 'name', label: 'Name', type: 'text' },
        {
            key: 'species',
            label: 'Species',
            type: 'select',
            options: [
                { value: 'zebra', label: 'zebra' },
                { value: 'lion', label: 'lion' },
            ],
        },
        { key: 'active', label: 'Active', type: 'bool' },
        { key: 'weight', label: 'Weight', type: 'number' },
        { key: 'price', label: 'Price', type: 'money' },
        { key: 'fee', label: 'Fee', type: 'money', currency: 'fee_currency' },
        { key: 'fee_currency', label: 'Currency', type: 'text' },
        { key: 'born', label: 'Born', type: 'date', textDay: true },
        { key: 'place', label: 'Place', type: 'number' },
    ],
    links: [
        { key: 'site', label: 'Site', target: 'zoo.sites', cardinality: 'toOne', field: 'site' },
    ],
    currency: async () => 'USD',
}
const sites: ReportSource = {
    key: 'zoo.sites',
    label: 'Sites',
    reads: { collection: 'zoo/sites' },
    fields: [
        { key: 'name', label: 'Name', type: 'text' },
        {
            key: 'region',
            label: 'Region',
            type: 'select',
            options: [
                { value: 'north', label: 'North' },
                { value: 'south', label: 'South' },
            ],
        },
    ],
    links: [],
}

let db: DatabaseSync
beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
})

const path = (...fields: string[]) => fields.map(field => ({ field }))
const bySpecies = { value: path('id'), label: path('name'), group: path('species') }

interface Setup {
    visible?: Visible
    on?: DatabaseSync
    /** Other params, with a value each. */
    params?: { defs: object[]; values: Record<string, unknown> }
}

function setUp(from: object, { visible = ANN, on = db, params }: Setup = {}) {
    const sources = buildSources([animals, sites], null)
    expect(sources.problems).toEqual({})
    const param = {
        id: 'animals',
        type: 'choice',
        label: 'Animals',
        multiple: true,
        optionsFrom: { source: 'zoo.animals', ...from },
    }
    const loaded = loadSpec(
        {
            version: 4,
            source: 'zoo.animals',
            columns: [{ id: 'name', path: path('name') }],
            params: [...(params?.defs ?? []), param],
        },
        sources.sources
    )
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const { plan } = loaded.spec
    const options = plan.options.get('animals')
    if (!options) throw new Error('the param has no options')
    const facts = new RunFacts({
        plan,
        params: resolveParams(plan.spec.params ?? [], params?.values ?? {}, {
            today: '2026-03-15',
            fiscalStart: 1,
        }),
        fiscalStart: 1,
        zone: { name: 'UTC', changes: [] },
        tables: sources.tables,
        reader: { query: {} } as ReportReader,
        reading: nodeRead(on, visible),
        limits: { timeoutMs: 5000 },
    })
    return {
        page: (ask: OptionsAsk = {}) => optionsPage(facts, options, ask),
        labelled: (values: string[]) => labelledOptions(facts, options, values),
    }
}

const labels = ({ options }: { options: { label: string }[] }) => options.map(one => one.label)

/** The labels of each page. */
async function pagesOf(from: object, ask: OptionsAsk, setup?: Setup): Promise<string[][]> {
    const { page } = setUp(from, setup)
    const pages: string[][] = []
    let after: string | undefined
    do {
        const answer = await page({ ...ask, after })
        // The groups come with the first page only
        if (after !== undefined) expect(answer.groups).toEqual([])
        pages.push(labels(answer))
        after = answer.next
    } while (after !== undefined && pages.length < 20)
    return pages
}

function withRows(sql: string): DatabaseSync {
    const more = new DatabaseSync(':memory:')
    more.exec(SCHEMA)
    more.exec(sql)
    return more
}

describe('a page', () => {
    test('has the options and the groups of the rows that the reader sees', async () => {
        const { page, labelled } = setUp(bySpecies)
        expect(await page()).toEqual({
            options: [
                { value: 'kit', label: 'Kit', group: 'cat' },
                { value: 'leo', label: 'Leo', group: 'lion' },
                { value: 'zed', label: 'Zed', group: 'zebra' },
            ],
            groups: [
                { value: 'cat', label: 'cat' },
                { value: 'lion', label: 'lion' },
                { value: 'zebra', label: 'zebra' },
            ],
        })
        expect(labels(await page({ search: 'o' }))).toEqual(['Leo'])
        expect(labels(await page({ group: 'lion' }))).toEqual(['Leo'])
        expect(labels(await page({ group: 'monkey' }))).toEqual([])
        expect(await labelled(['leo', 'mo'])).toEqual([
            { value: 'leo', label: 'Leo', group: 'lion' },
        ])
    })

    test('goes on after the last option, and the groups come one time', async () => {
        const first = await setUp(bySpecies).page({ limit: 2 })
        expect(labels(first)).toEqual(['Kit', 'Leo'])
        expect(first.groups).toHaveLength(3)
        expect(await pagesOf(bySpecies, { limit: 2 })).toEqual([['Kit', 'Leo'], ['Zed']])
        // A last page that is full has no next one
        expect(await pagesOf(bySpecies, { limit: 3 })).toEqual([['Kit', 'Leo', 'Zed']])
    })

    test('has 50 options without a limit', async () => {
        const rows = Array.from({ length: 60 }, (_, i) => `('a${i}', 'A${i}')`)
        const on = withRows(`INSERT INTO zoo_animals (id, name) VALUES ${rows.join()}`)
        const pages = await pagesOf(bySpecies, {}, { on, visible: {} })
        expect(pages.map(page => page.length)).toEqual([50, 14])
    })

    test('ends between two options with one label', async () => {
        const on = withRows(
            "INSERT INTO zoo_animals (id, name, species) VALUES ('leo2', 'Leo', 'lion'), ('leo0', 'Leo', 'lion')"
        )
        const { page } = setUp(bySpecies, { on, visible: {} })
        const values: string[] = []
        let after: string | undefined
        do {
            const answer = await page({ limit: 1, after })
            values.push(...answer.options.map(({ value }) => value))
            after = answer.next
        } while (after)
        expect(values).toEqual(['kit', 'leo', 'leo0', 'leo2', 'mo', 'zed'])
    })

    test.each([
        ['no cursor', 'garbage'],
        ['a cursor with other keys', btoa(JSON.stringify({ k: '[]', v: [] }))],
    ])('%s is refused by path', async (_name, after) => {
        await expect(setUp(bySpecies).page({ after })).rejects.toMatchObject({
            path: 'after',
            message: 'the cursor is not one this list gave',
        })
    })

    test('a cursor of another order is refused', async () => {
        const { next } = await setUp(bySpecies).page({ limit: 1 })
        const ordered = setUp({ ...bySpecies, order: path('place') })
        await expect(ordered.page({ after: next })).rejects.toMatchObject({ path: 'after' })
    })
})

describe('the order of the pages', () => {
    const { group: _, ...plain } = bySpecies

    test.each<[string, object, string[]]>([
        [
            'by an order path, with a blank one last',
            { order: path('place') },
            ['Zed', 'Kit', 'Leo'],
        ],
        [
            'of the declared groups',
            { group: path('species'), groupOrder: { by: 'declared' } },
            ['Zed', 'Leo', 'Kit'],
        ],
        [
            'of the groups by a path, with a blank one last',
            { group: path('species'), groupOrder: { by: 'path', path: path('place') } },
            ['Zed', 'Kit', 'Leo'],
        ],
        ['of numbers by their value', { label: path('weight') }, ['4', '190', '300']],
        [
            'with a blank label first',
            { label: path('born') },
            ['(none)', '2019-02-10', '2020-05-01'],
        ],
    ])('%s', async (_name, from, expected) => {
        const all = { ...plain, ...from }
        expect(labels(await setUp(all).page())).toEqual(expected)
        expect(await pagesOf(all, { limit: 1 })).toEqual(expected.map(label => [label]))
    })

    test('natural', async () => {
        const on = withRows(
            "DELETE FROM zoo_animals; INSERT INTO zoo_animals (id, name) VALUES ('1', 'A-10'), ('2', 'A-2'), ('3', 'a-2'), ('4', '')"
        )
        const setup = { on, visible: {} }
        const from = { ...plain, natural: true }
        const expected = labels(await setUp(from, setup).page())
        expect(expected.indexOf('A-2')).toBeLessThan(expected.indexOf('A-10'))
        expect(expected[0]).toBe('(none)')
        expect((await pagesOf(from, { limit: 1 }, setup)).flat()).toEqual(expected)
    })
})

describe('a search', () => {
    test('has no difference of case, in each script', async () => {
        const on = withRows(
            "INSERT INTO zoo_animals (id, name) VALUES ('emile', 'Émile'), ('percent', '100% _x_')"
        )
        const { page } = setUp(bySpecies, { on, visible: {} })
        for (const search of ['émile', 'ÉMILE', 'mIL']) {
            expect(labels(await page({ search }))).toEqual(['Émile'])
        }
        expect(labels(await page({ search: '% _' }))).toEqual(['100% _x_'])
        expect(labels(await page({ search: '%' }))).toEqual(['100% _x_'])
        // An empty search is no search
        expect(labels(await page({ search: '' }))).toHaveLength(6)
    })

    test('reads what the picker shows', async () => {
        const { page } = setUp({ value: path('id'), label: path('active') }, { visible: {} })
        expect(labels(await page({ search: 'yes' }))).toEqual(['Yes', 'Yes'])
    })

    test('lists only the groups with an option that it finds, and moves no group', async () => {
        const { page } = setUp(
            { ...bySpecies, groupOrder: { by: 'path', path: path('place') } },
            { visible: {} }
        )
        const { groups } = await page({ search: 'e' })
        expect(groups.map(({ value }) => value)).toEqual(['zebra', 'lion'])
    })
})

describe('the groups', () => {
    const groupsBy = async (group: object[], setup?: Setup) =>
        (await setUp({ ...bySpecies, group }, setup).page()).groups

    test('of a link show the label of the record, and the options with none are the blank group', async () => {
        const { page } = setUp({ ...bySpecies, group: [{ link: 'site' }] })
        const { options, groups } = await page()
        expect(groups).toEqual([
            { value: '', label: '(none)' },
            { value: 'n', label: 'North' },
            { value: 's', label: 'South' },
        ])
        expect(options[0]).toEqual({ value: 'kit', label: 'Kit' })
        expect(labels(await page({ group: 'n' }))).toEqual(['Leo'])
        expect(labels(await page({ group: '' }))).toEqual(['Kit'])
    })

    test('a hidden record is the blank group', async () => {
        const visible = { ...ANN, 'zoo/sites': [] }
        expect(await groupsBy([{ link: 'site' }], { visible })).toEqual([
            { value: '', label: '(none)' },
        ])
    })

    test.each<[string, object[]]>([
        [
            'active',
            [
                { value: '0', label: 'No' },
                { value: '1', label: 'Yes' },
            ],
        ],
        [
            'weight',
            [
                { value: '4', label: '4', type: 'number' },
                { value: '190', label: '190', type: 'number' },
                { value: '300', label: '300', type: 'number' },
            ],
        ],
        [
            'price',
            [
                { value: '5000 USD', label: '5000', type: 'money', currency: 'USD' },
                { value: '120000 USD', label: '120000', type: 'money', currency: 'USD' },
                { value: '500000 USD', label: '500000', type: 'money', currency: 'USD' },
            ],
        ],
        [
            'born',
            [
                { value: '', label: '(none)' },
                { value: '2019-02-10', label: '2019-02-10', type: 'date' },
                { value: '2020-05-01', label: '2020-05-01', type: 'date' },
            ],
        ],
    ])('of the field %s have its type', async (field, expected) => {
        expect(await groupsBy(path(field))).toEqual(expected)
    })

    test('of two amounts in two currencies are two groups', async () => {
        const { page } = setUp({ ...bySpecies, group: path('fee') }, { visible: {} })
        const { groups } = await page()
        expect(groups.map(({ value }) => value)).toEqual([
            '50 USD',
            '300 EUR',
            '300 USD',
            '700 EUR',
        ])
        expect(labels(await page({ group: '300 EUR' }))).toEqual(['Mo'])
    })

    test('stop at 200 and say so', async () => {
        const { page } = setUp(bySpecies)
        expect(await page()).not.toHaveProperty('groupsCut')
        const more = (count: number) =>
            withRows(
                `DELETE FROM zoo_animals; INSERT INTO zoo_animals (id, name, species) VALUES ${Array.from(
                    { length: count },
                    (_, i) => `('a${i}', 'A${i}', 's${i}')`
                ).join()}`
            )
        const full = await setUp(bySpecies, { on: more(200), visible: {} }).page()
        expect(full.groups).toHaveLength(200)
        expect(full).not.toHaveProperty('groupsCut')
        const cut = await setUp(bySpecies, { on: more(201), visible: {} }).page()
        expect(cut.groups).toHaveLength(200)
        expect(cut.groupsCut).toBe(true)
    })
})

test('a where reads the other params', async () => {
    const where = { op: 'eq', args: [{ path: path('species') }, { param: 'kind' }] }
    const params = { defs: [{ id: 'kind', type: 'text', label: 'Kind' }], values: { kind: 'lion' } }
    expect(labels(await setUp({ ...bySpecies, where }, { params }).page())).toEqual(['Leo'])
})
