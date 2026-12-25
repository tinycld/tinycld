// The sources of the specs of the reports: a link to one and a link to many, money, a number, a day, a day that a second
// field reads, a date-time, selects, a heading, a union of two collections, and a source with one row.
import {
    ReaderRefused,
    type ReportField,
    type ReportSource,
} from '@tinycld/core/server/reports/registry'

type Aggregates = NonNullable<ReportField['aggregates']>

const SUM_ALL: Aggregates = ['sum', 'avg', 'min', 'max', 'count', 'countDistinct']
const MIN_MAX: Aggregates = ['min', 'max', 'count', 'countDistinct']
const COUNT_ONLY: Aggregates = ['count', 'countDistinct']

const heading = async () => 'Stub Sales Co'

const amount: ReportField = {
    key: 'amount',
    label: 'Amount',
    type: 'money',
    aggregates: SUM_ALL,
    currency: 'currency',
}
const customer: ReportField = {
    key: 'customer',
    label: 'Customer',
    type: 'text',
    aggregates: COUNT_ONLY,
}
const currency: ReportField = { key: 'currency', label: 'Currency', type: 'text' }
const day: ReportField = {
    key: 'day',
    label: 'Day',
    type: 'date',
    textDay: true,
    aggregates: MIN_MAX,
}

const teamLink = {
    key: 'team',
    label: 'Team',
    target: 'salesstub.teams',
    cardinality: 'toOne',
    field: 'team',
} as const

const sales: ReportSource = {
    key: 'salesstub.sales',
    label: 'Stub sales',
    reads: { collection: 'salesstub/sales' },
    fields: [
        customer,
        amount,
        { key: 'cost', label: 'Cost', type: 'money', aggregates: SUM_ALL, currency: 'currency' },
        { key: 'quantity', label: 'Quantity', type: 'number', aggregates: SUM_ALL },
        currency,
        day,
        { ...day, key: 'booked', column: 'booked_on', label: 'Booked' },
        { key: 'created', label: 'Created', type: 'datetime', aggregates: MIN_MAX },
        {
            key: 'status',
            label: 'Status',
            type: 'select',
            options: [
                { value: 'open', label: 'Open' },
                { value: 'paid', label: 'Paid' },
            ],
        },
    ],
    links: [teamLink],
    heading,
}

const teams: ReportSource = {
    key: 'salesstub.teams',
    label: 'Stub teams',
    reads: { collection: 'salesstub/teams' },
    fields: [
        { key: 'name', label: 'Name', type: 'text', aggregates: MIN_MAX },
        // North, South, East is not the order of the alphabet, so a picker in this order differs from one by name
        {
            key: 'region',
            label: 'Region',
            type: 'select',
            options: [
                { value: 'north', label: 'North' },
                { value: 'south', label: 'South' },
                { value: 'east', label: 'East' },
            ],
        },
    ],
    links: [
        {
            key: 'sales',
            label: 'Sales',
            target: 'salesstub.sales',
            cardinality: 'toMany',
            backField: 'team',
        },
    ],
    heading,
}

const activityColumns = {
    customer: 'customer',
    amount: 'amount',
    currency: 'currency',
    day: 'day',
    team: 'team',
}

// Sales and returns as one source: each row keeps its kind
const activity: ReportSource = {
    key: 'salesstub.activity',
    label: 'Stub activity',
    reads: {
        parts: [
            { collection: 'salesstub/sales', columns: activityColumns, values: { kind: 'sale' } },
            {
                collection: 'salesstub/returns',
                columns: activityColumns,
                values: { kind: 'return' },
            },
        ],
    },
    fields: [
        customer,
        {
            key: 'kind',
            label: 'Kind',
            type: 'select',
            options: [
                { value: 'sale', label: 'Sale' },
                { value: 'return', label: 'Return' },
            ],
        },
        amount,
        currency,
        day,
    ],
    links: [teamLink],
    heading,
}

// The one row that a header line looks up
const floors: ReportSource = {
    key: 'salesstub.floors',
    label: 'Stub floors',
    reads: { collection: 'salesstub/floors' },
    fields: [
        { key: 'name', label: 'Name', type: 'text', aggregates: MIN_MAX },
        { key: 'floor', label: 'Floor', type: 'money', aggregates: SUM_ALL, currency: 'currency' },
        currency,
    ],
    links: [],
    heading,
    // The one source that refuses a reader, for the spec of the refusal
    admit: async ({ user }) => {
        if (user.role === 'guest') throw new ReaderRefused(403, 'The floor list is for members.')
    },
}

// The package draws the reports of this source on its own route, and gives the region of each call: see `report-host.ts`
const hosted: ReportSource = {
    key: 'salesstub.hosted',
    label: 'Stub hosted list',
    reads: { collection: 'salesstub/teams' },
    fields: [
        { key: 'name', label: 'Name', type: 'text', aggregates: MIN_MAX },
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
    heading,
    scope: ({ region }) => (region ? [{ field: 'region', equals: region }] : []),
}

export const sources: readonly ReportSource[] = [sales, teams, activity, floors, hosted]
