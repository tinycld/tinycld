import {
    collection,
    defineSchema,
    ferrobaseSchema,
    int,
    or,
    text as textField,
} from '@ferrobase/client/schema'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { catalogOf } from '@tinycld/core/server/internal/reports/engine/sources/catalog'
import {
    type SchemaInfo,
    schemaInfoOf,
} from '@tinycld/core/server/internal/reports/engine/sources/schema-info'
import type {
    ReportField,
    ReportSource,
    SourcePart,
} from '@tinycld/core/server/internal/reports/source-types'
import ruleForms from '@tinycld/core/server/internal/reports/testing/rule-forms'
import type { SourceLink } from '@tinycld/core/shared/internal/reports/definition/sources'
import { describe, expect, test } from 'vitest'

const text = { type: 'text' }
const relation = (target: string) => ({ type: 'relation', target })
const schema: SchemaInfo = {
    'zoo/teams': { fields: { name: text } },
    'zoo/sales': {
        fields: {
            total: { type: 'int' },
            rate: { type: 'real' },
            note: text,
            currency: text,
            day: text,
            sold: { type: 'date' },
            paid: { type: 'bool' },
            state: { type: 'enum', values: ['open', 'closed'] },
            team: relation('zoo/teams'),
            seller: relation('users'),
            users: relation('users'),
            Users: relation('zoo/teams'),
        },
    },
    'zoo/gifts': { fields: { label: text, squad: relation('zoo/teams'), place: text } },
    users: { fields: { name: text } },
}

const field = (
    key: string,
    type: ReportField['type'],
    more: Partial<ReportField> = {}
): ReportField => ({ key, label: key, type, ...more })
const toOne = (key: string, target: string, name = key): SourceLink => ({
    key,
    label: key,
    target,
    cardinality: 'toOne',
    field: name,
})
const toMany = (key: string, target: string, backField: string): SourceLink => ({
    key,
    label: key,
    target,
    cardinality: 'toMany',
    backField,
})

const teams = (more: Partial<ReportSource> = {}): ReportSource => ({
    key: 'zoo.teams',
    label: 'Teams',
    reads: { collection: 'zoo/teams' },
    fields: [field('name', 'text')],
    links: [toMany('sales', 'zoo.sales', 'team')],
    ...more,
})
const sales = (column = 'total', more: Partial<ReportSource> = {}): ReportSource => ({
    key: 'zoo.sales',
    label: 'Sales',
    reads: { collection: 'zoo/sales' },
    fields: [
        field('amount', 'money', { column, currency: 'currency', aggregates: ['sum'] }),
        field('currency', 'text'),
    ],
    links: [toOne('team', 'zoo.teams')],
    ...more,
})
const withField = (...fields: ReportField[]) =>
    sales('total', { fields: [...sales().fields, ...fields] })

const problemsOf = (entry: ReportSource) =>
    buildSources([entry, teams({ links: [] })], schema).problems[entry.key]

describe('a sound source', () => {
    const { sources, tables, problems } = buildSources([teams(), sales()], schema)

    test('is there, by its key', () => {
        expect(problems).toEqual({})
        expect([...sources.keys()]).toEqual(['zoo.sales', 'zoo.teams'])
    })

    test('has its columns only in the table', () => {
        expect(JSON.stringify([...sources.values()])).not.toMatch(/total|zoo\/|column|reads/)
        const table = tables.get('zoo.sales')
        expect(table?.isUnion).toBe(false)
        expect(table?.parts).toEqual([
            {
                collection: 'zoo/sales',
                columns: new Map([
                    ['id', 'id'],
                    ['amount', 'total'],
                    ['currency', 'currency'],
                ]),
                values: new Map(),
            },
        ])
    })

    test('is there with no schema too, as on the server', () => {
        expect(buildSources([teams(), sales()], null).sources.size).toBe(2)
    })
})

describe('a column with a read rule of its own', () => {
    const compiled = defineSchema({
        sales: collection({
            fields: { total: int(), currency: textField(), note: textField() },
            fieldRules: { note: { read: () => or() } },
            rules: {},
        }),
    }).compiled
    const masked = { ...schema, ...schemaInfoOf('zoo', compiled) }
    const problemsWith = (
        maskedColumns?: string[],
        reads: ReportField[] = [field('note', 'text')]
    ) =>
        buildSources([sales('total', { links: [], maskedColumns, fields: reads })], masked)
            .problems['zoo.sales']

    // The server refuses a filter on it, so a report with one would fail
    test('needs a place in the source when a field reads it', () => {
        expect(problemsWith()).toEqual([
            'the column "note" has a read rule, so it needs a place in `maskedColumns`',
        ])
        expect(problemsWith(['note'])).toBeUndefined()
        expect(problemsWith(undefined, [field('currency', 'text')])).toBeUndefined()
    })

    test('needs a place in the source when a link of another source reads it', () => {
        const hidden = {
            ...schema['zoo/sales']?.fields,
            team: { ...relation('zoo/teams'), isMasked: true },
        }
        const { problems } = buildSources([teams(), sales()], {
            ...schema,
            'zoo/sales': { fields: hidden },
        })
        expect(problems['zoo.sales']).toEqual([
            'the column "team" has a read rule, so it needs a place in `maskedColumns`',
        ])
    })

    test('needs a place in the source when its link to itself reads it', () => {
        const tree = (maskedColumns?: string[]): ReportSource => ({
            ...teams({ links: [toMany('children', 'zoo.teams', 'parent')] }),
            maskedColumns,
        })
        const info = {
            'zoo/teams': {
                fields: { name: text, parent: { ...relation('zoo/teams'), isMasked: true } },
            },
        }
        expect(buildSources([tree()], info).problems['zoo.teams']).toEqual([
            'the column "parent" has a read rule, so it needs a place in `maskedColumns`',
        ])
        expect(buildSources([tree(['parent'])], info).problems).toEqual({})
    })

    test('a name of another column is a problem', () => {
        expect(problemsWith(['note', 'currency'])).toEqual([
            '`maskedColumns` names "currency", and the source reads no such column with a read rule',
        ])
    })
})

test('a source with a missing column is left out, with the sources that link to it', () => {
    const { sources, problems } = buildSources([sales('nope'), teams()], schema)
    expect([...sources.keys()]).toEqual([])
    expect(problems).toEqual({
        'zoo.sales': ['field "amount": the collection "zoo/sales" has no column "nope"'],
        'zoo.teams': ['link "sales": the source "zoo.sales" is left out'],
    })
})

describe('a name that is not in the schema leaves the source out', () => {
    // The server did not see the name of a table after some of these characters
    const oddNames = (name: string) => [
        ...['\u{feff}', '\u{a0}', '\u{2028}', '\u{3000}', '\t', ' ', '/* */'].flatMap(space => [
            `${space}${name}`,
            `${name}${space}`,
        ]),
        `${name}" --`,
        // Each object of JavaScript has these
        'constructor',
        'toString',
    ]
    const union = (more: Partial<SourcePart>) =>
        sales('total', {
            reads: {
                parts: [
                    {
                        collection: 'zoo/gifts',
                        columns: { name: 'label', team: 'squad' },
                        ...more,
                    },
                    { collection: 'zoo/sales', columns: { name: 'note' } },
                ],
            },
            fields: [field('name', 'text')],
            links: [],
        })

    test.each<[string, string, (name: string) => ReportSource]>([
        ['a collection', 'zoo/sales', name => sales('total', { reads: { collection: name } })],
        ['a column', 'total', name => sales(name)],
        [
            'the field of a link',
            'team',
            name => sales('total', { links: [toOne('team', 'zoo.teams', name)] }),
        ],
        ['a collection to watch', 'zoo/teams', name => sales('total', { watch: [name] })],
        ['the collection of a part', 'zoo/gifts', name => union({ collection: name })],
        ['a column of a part', 'label', name => union({ columns: { name } })],
        [
            'a column of a part for a link',
            'squad',
            name => union({ columns: { name: 'label', team: name } }),
        ],
    ])('%s', (_, name, entryOf) => {
        expect(problemsOf(entryOf(name))).toBeUndefined()
        for (const odd of oddNames(name))
            expect(problemsOf(entryOf(odd)), JSON.stringify(odd)).toBeDefined()
    })

    test.each([
        ['one collection', sales()],
        ['parts', union({})],
    ])('the back field of a link to a source with %s', (_, target) => {
        const problems = (name: string) =>
            buildSources([target, teams({ links: [toMany('sales', 'zoo.sales', name)] })], schema)
                .problems['zoo.teams']
        expect(problems('team')).toBeUndefined()
        for (const odd of oddNames('team')) expect(problems(odd), JSON.stringify(odd)).toBeDefined()
    })

    test('a key of a source with the name of a part of each object is a sound key', () => {
        const entry = union({ columns: { constructor: 'label' } })
        const parts = { ...entry, fields: [field('name', 'text'), field('constructor', 'text')] }
        expect(problemsOf(parts)).toBeUndefined()
    })
})

test('the id of a record and each type of a field have a column', () => {
    const { problems } = buildSources(
        [
            teams(),
            withField(
                field('rate', 'number'),
                field('sold', 'date'),
                field('sold_at', 'datetime', { column: 'sold' }),
                field('day', 'date', { textDay: true }),
                field('paid', 'bool'),
                field('state', 'select', { options: [{ value: 'open', label: 'Open' }] }),
                field('seller', 'relation'),
                field('number', 'text', { column: 'id' })
            ),
        ],
        schema
    )
    expect(problems).toEqual({})
})

describe('a source of a wrong form is left out', () => {
    test.each<[string, ReportSource, string]>([
        ['no collection', sales('total', { reads: { collection: '' } }), 'needs a collection'],
        ['no label', sales('total', { label: '' }), 'needs a label'],
        ['a key two times', withField(field('team', 'text')), 'the key "team" is there two times'],
        ['a wrong key', withField(field('a b', 'text')), '"a b" is no key'],
        ['its own field id', withField(field('id', 'relation')), 'each source has "id"'],
        ['no label of a field', withField(field('note', 'text', { label: '' })), 'needs a label'],
        [
            'a type that no field has',
            withField(field('note', JSON.parse('"blob"'))),
            'no type "blob"',
        ],
        [
            'the sum of a day',
            withField(field('sold', 'date', { aggregates: ['sum'] })),
            'sum needs a number or an amount',
        ],
        ['a select with no option', withField(field('state', 'select')), 'has options'],
        [
            'options of a text',
            withField(field('note', 'text', { options: [{ value: 'a', label: 'A' }] })),
            'has options',
        ],
        [
            'a day as text in a number',
            withField(field('rate', 'number', { textDay: true })),
            'only a date',
        ],
        [
            'a currency that is no text',
            withField(field('fee', 'money', { column: 'total', currency: 'amount' })),
            'the currency "amount" is no text field of this source',
        ],
        [
            'an amount with no currency',
            withField(field('fee', 'money', { column: 'total' })),
            'an amount needs a currency field, or the source needs `currency`',
        ],
        [
            'a currency of a number',
            withField(field('rate', 'number', { currency: 'currency' })),
            'only an amount has a currency',
        ],
        [
            'a link with no target',
            sales('total', { links: [toOne('team', '')] }),
            'needs a label and a target',
        ],
        [
            'a link to one with a back field',
            sales('total', { links: [{ ...toOne('team', 'zoo.teams'), backField: 'x' }] }),
            'has `field` and no `backField`',
        ],
        [
            'a link to many with no back field',
            sales('total', { links: [{ ...toMany('teams', 'zoo.teams', '') }] }),
            'has `backField` and no `field`',
        ],
        [
            'an old name that is a key',
            sales('total', { aliases: { amount: 'currency' } }),
            'the old name "amount" is still a key',
        ],
        [
            'an old name of nothing',
            sales('total', { aliases: { price: 'cost' } }),
            'the old name "price" names "cost", which is no key',
        ],
        [
            'an old name of an old name',
            sales('total', { aliases: { price: 'cost', cost: 'amount' } }),
            'the old name "price" names "cost", which is no key',
        ],
        [
            'an exception with no reason',
            sales('total', { slowRule: ' ' }),
            '`slowRule` needs a reason',
        ],
    ])('%s', (_, entry, problem) => {
        expect(problemsOf(entry)?.join('; ')).toContain(problem)
        expect(buildSources([entry], null).sources.size).toBe(0)
    })
})

// The build of a package does not check its types, so a source can have any form
describe('a source with a part that is no list or no object', () => {
    const good = teams({ links: [] })
    const without = (name: keyof ReportSource) =>
        Object.fromEntries(Object.entries(sales()).filter(([key]) => key !== name))
    const [amount] = sales().fields
    const parts = [
        { collection: 'zoo/sales', columns: { amount: 'total' } },
        { collection: 'zoo/gifts' },
    ]

    test.each<[string, object, string]>([
        ['no links', without('links'), '`links` is no list'],
        ['no fields', without('fields'), '`fields` is no list'],
        ['no reads', without('reads'), '`reads` is no object'],
        ['reads null', { ...sales(), reads: null }, '`reads` is no object'],
        ['reads a text', { ...sales(), reads: 'zoo/sales' }, '`reads` is no object'],
        [
            'a collection that is no text',
            { ...sales(), reads: { collection: ['zoo/sales'] } },
            '`reads.collection` is no text',
        ],
        ['a null field', { ...sales(), fields: [amount, null] }, '`fields.1` is no object'],
        ['a null link', { ...sales(), links: [null] }, '`links.0` is no object'],
        ['a field with no key', { ...sales(), fields: [{}] }, '`fields.0.key` is no text'],
        [
            'a column that is no text',
            { ...sales(), fields: [{ ...amount, column: 5 }] },
            '`fields.0.column` is no text',
        ],
        [
            'aggregates that are no list',
            { ...sales(), fields: [{ ...amount, aggregates: 5 }] },
            '`fields.0.aggregates` is no list',
        ],
        [
            'options null',
            { ...sales(), fields: [{ ...amount, options: null }] },
            '`fields.0.options` is no list',
        ],
        [
            'a null option',
            { ...sales(), fields: [{ ...amount, options: [null] }] },
            '`fields.0.options.0` is no object',
        ],
        ['aliases null', { ...sales(), aliases: null }, '`aliases` is no object'],
        ['watch a text', { ...sales(), watch: 'zoo/teams' }, '`watch` is no list'],
        ['maskedColumns a text', { ...sales(), maskedColumns: 'a' }, '`maskedColumns` is no list'],
        ['a slowRule of a number', { ...sales(), slowRule: 5 }, '`slowRule` is no text'],
        ['parts no list', { ...sales(), reads: { parts: {} } }, '`reads.parts` is no list'],
        [
            'a null part',
            { ...sales(), reads: { parts: [...parts, null] } },
            '`reads.parts.2` is no object',
        ],
        [
            'columns null',
            { ...sales(), reads: { parts: [{ ...parts[0], columns: null }] } },
            '`reads.parts.0.columns` is no object',
        ],
        [
            'values null',
            { ...sales(), reads: { parts: [{ ...parts[0], values: null }] } },
            '`reads.parts.0.values` is no object',
        ],
    ])('%s: only this one is left out', (_, form, problem) => {
        const entry: ReportSource = JSON.parse(JSON.stringify(form))
        for (const known of [schema, null]) {
            const { sources, problems } = buildSources([entry, good], known)
            expect([...sources.keys()]).toEqual(['zoo.teams'])
            expect(problems['zoo.sales']).toContain(problem)
        }
    })

    test('leaves out a source that links to it, with the reason', () => {
        const entry: ReportSource = JSON.parse(JSON.stringify(without('fields')))
        expect(buildSources([entry, teams()], schema).problems).toEqual({
            'zoo.sales': ['`fields` is no list'],
            'zoo.teams': ['link "sales": the source "zoo.sales" is left out'],
        })
    })
})

test('an amount needs no currency field when the source has a currency', () => {
    const currency = async () => 'EUR'
    const entry = sales('total', { fields: [field('total', 'money')], currency })
    expect(problemsOf(entry)).toBeUndefined()
})

describe('a source that does not fit the schema is left out', () => {
    test.each<[string, ReportSource, string]>([
        [
            'a column with the name of a table',
            withField(field('rater', 'relation', { column: 'users' })),
            'the server cannot read the column "users" of "zoo/sales", because a table has this name',
        ],
        [
            'a link by a column with the name of a table',
            sales('total', { links: [toOne('user', 'zoo.teams', 'Users')] }),
            'the server cannot read the column "Users" of "zoo/sales", because a table has this name',
        ],
        [
            'no such collection',
            sales('total', { reads: { collection: 'zoo/ghosts' } }),
            'there is no collection "zoo/ghosts"',
        ],
        [
            'another type',
            withField(field('note', 'number')),
            'field "note": the column "note" of "zoo/sales" is text, which number cannot read',
        ],
        [
            'an amount with a fraction',
            withField(field('rate', 'money', { currency: 'currency' })),
            'the column "rate" of "zoo/sales" is real, which money cannot read',
        ],
        [
            'an option that no row has',
            withField(field('state', 'select', { options: [{ value: 'lost', label: 'Lost' }] })),
            'the column "state" of "zoo/sales" has no option "lost"',
        ],
        [
            'a link by a relation to another collection',
            sales('total', { links: [toOne('team', 'zoo.teams', 'seller')] }),
            'link "team": "seller" of "zoo/sales" is no relation to "zoo/teams"',
        ],
        [
            'a link by a text',
            sales('total', { links: [toOne('team', 'zoo.teams', 'note')] }),
            '"note" of "zoo/sales" is no relation to "zoo/teams"',
        ],
        [
            'a link to a source that nobody gave',
            sales('total', { links: [toOne('team', 'zoo.pens')] }),
            'link "team": there is no source "zoo.pens"',
        ],
        [
            'a watched collection that is not there',
            sales('total', { watch: ['zoo/ghosts'] }),
            'there is no collection "zoo/ghosts" to watch',
        ],
    ])('%s', (_, entry, problem) => {
        expect(problemsOf(entry)?.join('; ')).toContain(problem)
    })
})

const FEEDS: SourcePart = {
    collection: 'zoo/sales',
    columns: { note: 'note', team: 'team' },
    values: { kind: 'sale' },
}
const GIFTS: SourcePart = {
    collection: 'zoo/gifts',
    columns: { note: 'label', team: 'squad' },
    values: { kind: 'gift' },
}
const union = (
    parts: SourcePart[] = [FEEDS, GIFTS],
    more: Partial<ReportSource> = {}
): ReportSource => ({
    key: 'zoo.moves',
    label: 'Moves',
    reads: { parts },
    fields: [
        field('note', 'text'),
        field('kind', 'select', {
            options: [
                { value: 'sale', label: 'Sale' },
                { value: 'gift', label: 'Gift' },
            ],
        }),
    ],
    links: [toOne('team', 'zoo.teams')],
    ...more,
})

describe('a source with parts', () => {
    test('has the columns and the values of each part', () => {
        const entries = [union(), teams({ links: [toMany('moves', 'zoo.moves', 'team')] })]
        const { sources, tables, problems } = buildSources(entries, schema)
        expect(problems).toEqual({})
        expect([...sources.keys()]).toEqual(['zoo.moves', 'zoo.teams'])
        const table = tables.get('zoo.moves')
        expect(table?.isUnion).toBe(true)
        expect(table?.parts[1]).toEqual({
            collection: 'zoo/gifts',
            columns: new Map([
                ['id', 'id'],
                ['note', 'label'],
                ['team', 'squad'],
            ]),
            values: new Map([['kind', 'gift']]),
        })
    })

    test('can have an amount and a bool that only values give', () => {
        const entry = union(
            [
                { ...FEEDS, values: { kind: 'sale', fee: 5, paid: true } },
                { ...GIFTS, values: { kind: 'gift', fee: 2, paid: false } },
            ],
            {
                fields: [...union().fields, field('fee', 'money'), field('paid', 'bool')],
                currency: async () => 'EUR',
            }
        )
        expect(problemsOf(entry)).toBeUndefined()
    })

    test.each<[string, ReportSource, string]>([
        ['one part', union([FEEDS]), 'two or more parts'],
        ['no collection', union([FEEDS, { ...GIFTS, collection: '' }]), 'needs a collection'],
        ['a collection two times', union([FEEDS, FEEDS]), '"zoo/sales" is two parts'],
        [
            'a field with a column',
            union(undefined, { fields: [field('note', 'text', { column: 'label' })] }),
            'the parts name its column',
        ],
        [
            'the column of the id',
            union([{ ...FEEDS, columns: { ...FEEDS.columns, id: 'id' } }, GIFTS]),
            '"id" is no key of a part',
        ],
        [
            'an empty column',
            union([{ ...FEEDS, columns: { ...FEEDS.columns, note: '' } }, GIFTS]),
            '"note" names no column',
        ],
        [
            'a value of no field',
            union([{ ...FEEDS, values: { kind: 'sale', shade: 'red' } }, GIFTS]),
            '"shade" is no field of the source',
        ],
        [
            'a value and a column',
            union([{ ...FEEDS, columns: { ...FEEDS.columns, kind: 'note' } }, GIFTS]),
            '"kind" is a column and a value',
        ],
        [
            'a value of another type',
            union([{ ...FEEDS, values: { kind: 42 } }, GIFTS]),
            'the value 42 does not fit "kind"',
        ],
        [
            'a value that is no option',
            union([{ ...FEEDS, values: { kind: 'loan' } }, GIFTS]),
            'the value "loan" does not fit "kind"',
        ],
        [
            'a field that no part has',
            union(undefined, { fields: [...union().fields, field('rate', 'number')] }),
            'field "rate": no part has it',
        ],
        [
            'a link that no part has',
            union(undefined, { links: [toOne('kind_link', 'zoo.teams', 'kind')] }),
            'link "kind_link": no part has a column for "kind"',
        ],
        [
            'a column that is not there',
            union([FEEDS, { ...GIFTS, columns: { ...GIFTS.columns, note: 'tail' } }]),
            'the collection "zoo/gifts" has no column "tail"',
        ],
        [
            'a column of a key that is no field',
            union([FEEDS, { ...GIFTS, columns: { ...GIFTS.columns, extra: 'tail' } }]),
            'the collection "zoo/gifts" has no column "tail"',
        ],
        [
            'a link by a text',
            union([FEEDS, { ...GIFTS, columns: { note: 'label', team: 'place' } }]),
            '"place" of "zoo/gifts" is no relation to "zoo/teams"',
        ],
    ])('%s: it is left out', (_, entry, problem) => {
        expect(problemsOf(entry)?.join('; ')).toContain(problem)
    })

    test('a back field that no part has leaves out the source of the link', () => {
        const entry = teams({ links: [toMany('moves', 'zoo.moves', 'owner')] })
        const { problems } = buildSources([entry, union(undefined, { links: [] })], schema)
        expect(problems).toEqual({
            'zoo.teams': ['link "moves": no part of "zoo.moves" has a column for "owner"'],
        })
    })

    // A relation has one target, so a part can hold the id of a row of another source with parts as text
    test('a text can link to another source with parts', () => {
        const other = union(undefined, {
            key: 'zoo.places',
            links: [],
        })
        const links = [toOne('place', 'zoo.places')]
        const parts = [FEEDS, { ...GIFTS, columns: { ...GIFTS.columns, place: 'place' } }]
        const { problems } = buildSources([union(parts, { links }), other], schema)
        expect(problems).toEqual({})
    })
})

describe('sameCurrencyAs', () => {
    const months = (sameCurrencyAs: string, key = 'zoo.months') =>
        sales('total', {
            key,
            fields: [sales().fields[0], field('currency', 'text', { sameCurrencyAs })],
        })

    test('names the currency field of another source', () => {
        const entries = [months('zoo.sales.currency'), sales(), teams({ links: [] })]
        expect(buildSources(entries, schema).problems).toEqual({})
    })

    test.each([
        ['zoo.weeks.currency', 'there is no source "zoo.weeks"'],
        ['zoo.sales.code', '"zoo.sales.code" is no currency field'],
        ['zoo.sales.amount', '"zoo.sales.amount" is no currency field'],
        ['zoo.years.currency', '"zoo.years.currency" names "zoo.sales.currency": name that one'],
        ['currency', '"currency" is not <source key>.<field key>'],
        ['zoo.months.currency', 'is a field of this source'],
    ])('%s: the source is left out', (name, problem) => {
        const years = months('zoo.sales.currency', 'zoo.years')
        const entries = [months(name), sales(), years, teams({ links: [] })]
        const { problems, sources } = buildSources(entries, schema)
        expect(problems['zoo.months']?.join('; ')).toContain(problem)
        expect([...sources.keys()]).toEqual(['zoo.sales', 'zoo.teams', 'zoo.years'])
    })

    test('is only for a currency field', () => {
        const entry = withField(field('note', 'text', { sameCurrencyAs: 'zoo.years.currency' }))
        expect(problemsOf(entry)).toEqual([
            'field "note": no amount has this field as its currency',
        ])
    })
})

test('the catalog has no collection and no column', () => {
    const { sources } = buildSources([teams(), sales()], schema)
    expect(catalogOf(sources)[0]).toEqual({
        key: 'zoo.sales',
        label: 'Sales',
        fields: [
            {
                key: 'id',
                label: 'ID',
                type: 'relation',
                aggregates: ['count', 'countDistinct'],
            },
            {
                key: 'amount',
                label: 'amount',
                type: 'money',
                aggregates: ['sum'],
                currency: 'currency',
            },
            {
                key: 'currency',
                label: 'currency',
                type: 'text',
                aggregates: ['count', 'countDistinct'],
            },
        ],
        links: [{ key: 'team', label: 'team', target: 'zoo.teams', cardinality: 'toOne' }],
    })
})

test('the catalog names no source that is not in it', () => {
    const { sources } = buildSources([teams(), sales()], schema)
    const some = new Map([...sources].filter(([key]) => key === 'zoo.sales'))
    expect(catalogOf(some)).toMatchObject([{ key: 'zoo.sales', links: [] }])
})

test('the information of a compiled schema has addresses', () => {
    const own = schemaInfoOf('widgets', ruleForms.compiled)
    expect(own['widgets/team_members']?.fields).toMatchObject({
        team: { type: 'relation', target: 'widgets/teams' },
        user: { type: 'relation', target: 'users' },
    })
    expect(schemaInfoOf(null, ferrobaseSchema.compiled).users?.fields.name).toEqual({
        type: 'text',
    })
})
