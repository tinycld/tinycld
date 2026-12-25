// The fixture package `salesstub`, which the specs of the reports use: its sources fit its schema, and the check of a
// definition accepts each report that it ships.
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { collectionsOf } from '@tinycld/core/server/internal/reports/engine/sources/schema-check'
import { schemaInfoOf } from '@tinycld/core/server/internal/reports/engine/sources/schema-info'
import { slowRuleOf } from '@tinycld/core/server/reports/slow-rule'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import { describe, expect, test } from 'vitest'
import schema from '../../../../../tests/fixtures/packages/salesstub/schema'
import { shippedReports } from '../../../../../tests/fixtures/packages/salesstub/server/shipped'
import { sources } from '../../../../../tests/fixtures/packages/salesstub/server/sources'

const built = buildSources(sources, {
    ...schemaInfoOf('salesstub', schema.compiled),
    ...schemaInfoOf(null, ferrobaseSchema.compiled),
})

const paramsByKey = new Map(
    shippedReports.map(({ key, spec }) => [key, (spec as ReportSpec).params ?? []])
)

test('the sources fit the schema of the package', () => {
    expect(built.problems).toEqual({})
    expect([...built.sources.keys()]).toEqual([
        'salesstub.activity',
        'salesstub.floors',
        'salesstub.hosted',
        'salesstub.sales',
        'salesstub.teams',
    ])
})

test('no read rule of a source is slow', () => {
    const addresses = sources.flatMap(source => collectionsOf(source))
    const slow = addresses.flatMap(address => {
        const [, collection = ''] = address.split('/')
        return slowRuleOf(schema, collection) ?? []
    })
    expect(addresses.length).toBeGreaterThan(0)
    expect(slow).toEqual([])
})

interface Shipped {
    key: string
    title: string
    revision: number
    unpublished?: true
    columns: string[]
    groups?: string[]
    layouts?: string[]
}

// What the old stub shipped, and the parts of the plan of each definition
const EXPECTED: Shipped[] = [
    {
        key: 'calendar_year',
        title: 'Stub calendar year',
        revision: 1,
        columns: ['customer', 'day', 'amount'],
    },
    {
        key: 'empty_text',
        title: 'Stub empty text',
        revision: 1,
        columns: ['customer', 'amount'],
    },
    {
        key: 'larger_side',
        title: 'Stub larger side',
        revision: 1,
        columns: ['customer', 'amount', 'cost', 'larger'],
    },
    {
        key: 'team_totals',
        title: 'Stub team totals',
        revision: 3,
        unpublished: true,
        columns: ['team', 'region', 'amount'],
        groups: ['byTeam'],
    },
    {
        key: 'team_balance',
        title: 'Stub team balance',
        revision: 1,
        unpublished: true,
        columns: [
            'customer',
            'team',
            'day',
            'status',
            'amount',
            'cost',
            'quantity',
            'sameDay',
            'balance',
        ],
        groups: ['byTeam'],
        layouts: ['tablet'],
    },
    {
        key: 'statement',
        title: 'Stub statement',
        revision: 1,
        columns: ['team', 'current', 'prior', 'change', 'pct', 'side', 'cls', 'knd'],
        groups: ['section', 'region', 'desk', 'byTeam'],
        layouts: ['mobile', 'tablet'],
    },
    {
        key: 'period_statement',
        title: 'Stub period statement',
        revision: 2,
        columns: ['customer', 'amount', 'share', 'side'],
        groups: ['section', 'byCustomer'],
    },
    {
        key: 'period_pivot',
        title: 'Stub period pivot',
        revision: 1,
        columns: ['customer', 'amount'],
        groups: ['byCustomer'],
    },
    {
        key: 'drill_target',
        title: 'Stub sales by team',
        revision: 1,
        unpublished: true,
        columns: ['team', 'day', 'amount'],
        groups: ['byTeam'],
        layouts: ['mobile'],
    },
    {
        key: 'drilled',
        title: 'Stub drilled sales',
        revision: 1,
        columns: ['team', 'region', 'amount'],
        groups: ['byRegion', 'byTeam'],
    },
    {
        key: 'drilled_pivot',
        title: 'Stub drilled by month',
        revision: 1,
        columns: ['team', 'amount'],
        groups: ['byTeam'],
    },
    {
        key: 'by_time',
        title: 'Stub sales by time',
        revision: 1,
        columns: ['created', 'customer', 'amount'],
    },
    {
        key: 'stock_count',
        title: 'Stub stock count',
        revision: 1,
        columns: ['customer', 'amount', 'cost', 'counted'],
        layouts: ['mobile'],
    },
    {
        key: 'natural_order',
        title: 'Stub natural order',
        revision: 1,
        columns: ['customer', 'team', 'amount'],
    },
    {
        key: 'blank_bin',
        title: 'Stub blank bin',
        revision: 1,
        columns: ['customer', 'bin', 'amount'],
        layouts: ['mobile'],
    },
    {
        key: 'cell_cap',
        title: 'Stub cell cap',
        revision: 1,
        columns: ['customer', 'team', 'amount'],
        layouts: ['desktop', 'tablet', 'mobile'],
    },
]

describe('the shipped reports', () => {
    test('are the 16 of the old stub, with their titles and revisions', () => {
        const heads = shippedReports.map(({ key, title, revision, unpublished }) => ({
            key,
            title,
            revision,
            unpublished,
        }))
        expect(heads).toEqual(
            EXPECTED.map(({ key, title, revision, unpublished }) => ({
                key: `salesstub.${key}`,
                title,
                revision,
                unpublished,
            }))
        )
    })

    test.each(EXPECTED)('$key loads', ({ key, columns, groups = [], layouts = [] }) => {
        const report = shippedReports.find(one => one.key === `salesstub.${key}`)
        const loaded = loadSpec(report?.spec, built.sources, paramsByKey)
        if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
        const { plan, definition, aliased } = loaded.spec
        const own = plan.columns.filter(column => !column.toneOf)
        expect(own.map(({ column }) => column.id)).toEqual(columns)
        expect(plan.groups.map(({ group }) => group.id)).toEqual(groups)
        expect((definition.display?.layouts ?? []).map(({ width }) => width)).toEqual(layouts)
        expect(aliased).toEqual([])
    })
})
