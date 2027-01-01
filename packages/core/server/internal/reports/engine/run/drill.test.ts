import { DatabaseSync } from 'node:sqlite'
import type { RunInput } from '@tinycld/core/server/internal/reports/engine/run/run'
import {
    fillFarm,
    growFarm,
    loadFarm,
    type Random,
    randomOf,
    runFarm,
    seenOf,
} from '@tinycld/core/server/internal/reports/engine/testing/farm'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import { expect, test } from 'vitest'

// The rows that a figure opens add up to the figure: random reports, each opened from all of its figures.

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i < path.length - 1 ? { link: name } : { field: name })),
})
const call = (op: string, ...args: object[]) => ({ op, args })
const param = (id: string) => ({ param: id })
const animal = { path: [{ link: 'animal' }] }

const optionsFrom = (source: string, value: object, label: object, group?: object) => ({
    source,
    value,
    label,
    ...group,
})
const PARAMS = [
    { id: 'period', type: 'dateRange', default: { preset: 'allDates' } },
    {
        id: 'species',
        type: 'choice',
        optionsFrom: optionsFrom('zoo.animals', field('species').path, field('species').path),
    },
    {
        id: 'animals',
        type: 'choice',
        multiple: true,
        optionsFrom: optionsFrom('zoo.animals', field('id').path, field('name').path, {
            group: field('species').path,
        }),
    },
    {
        id: 'kind',
        type: 'choice',
        optionsFrom: optionsFrom('zoo.meals', field('kind').path, field('kind').path),
    },
] as unknown as ParamDef[]

const inPeriod = call('between', field('day'), param('period'))
const isOfParams = [
    call('in', field('animal', 'id'), param('animals')),
    call('eq', field('kind'), param('kind')),
]
const sumGrams = call('sum', field('grams'))

const TARGET = 'zoo.meals_list'
const shipped = new Map([[TARGET, PARAMS]])
const target = loadFarm({
    params: PARAMS,
    filter: call(
        'and',
        inPeriod,
        call('eq', field('animal', 'species'), param('species')),
        ...isOfParams
    ),
    columns: [
        { id: 'kind', ...field('kind') },
        { id: 'grams', ...field('grams'), aggregate: 'sum' },
    ],
})
const drillTargets: RunInput['drillTargets'] = async () =>
    new Map([[TARGET, { reportId: 'r1', title: 'Meals' }]])

const yearBefore = (bound: 'from' | 'to') =>
    call('addMonths', { ...param('period'), bound }, { value: -12 })

const COPIES = { animals: param('animals'), kind: param('kind') }
/** By the group: its column, and the values that choose its rows in the other report. */
const GROUPS = {
    species: [
        { species: { groupKey: 'species' } },
        { animals: { group: { groupKey: 'species' } } },
    ],
    animal: [{ animals: { groupKey: 'animal' } }],
    kind: [{ kind: { groupKey: 'kind' } }],
} as const

function randomReport(random: Random) {
    const { pick, chance, below } = random
    const outer = pick(['species', 'animal', 'kind'])
    const hasSections = outer === 'species' && chance(0.3)
    const inner = outer === 'species' && chance(0.5) ? 'animal' : undefined
    const groups = [outer, ...(inner ? [inner] : [])] as (keyof typeof GROUPS)[]
    const form = pick([
        'total',
        'total',
        'rollup',
        'year before',
        'pivot',
        'pivot in the filter',
        'pivot of the period',
    ])
    // The group of a pick takes the place of the picked animals
    const byGroup = chance(0.4) ? 1 : 0
    const levels = (period?: object) =>
        Object.fromEntries(
            groups.map(id => [
                id,
                { ...COPIES, ...(period && { period }), ...(GROUPS[id][byGroup] ?? GROUPS[id][0]) },
            ])
        )
    const drill = (period?: object) => ({
        drill: {
            report: TARGET,
            levels: levels(period),
            ...(form.startsWith('pivot') && {
                pivotCells: {
                    period: { range: { from: { pivotBound: 'from' }, to: { pivotBound: 'to' } } },
                },
            }),
        },
    })
    const ofYearBefore = call(
        'if',
        call('between', field('day'), yearBefore('from'), yearBefore('to')),
        field('grams'),
        { value: null }
    )
    const figure = {
        total: { ...field('grams'), aggregate: 'sum' },
        rollup: { formula: call('coalesce', field('grams'), { value: 0 }), rollup: sumGrams },
        'year before': { formula: call('sum', ofYearBefore) },
    }
    const range = { range: { from: yearBefore('from'), to: yearBefore('to') } }
    const isBefore = form === 'year before'
    const isWhole = isBefore || form === 'pivot'
    const wholePeriod = isBefore ? range : undefined
    const period = isWhole ? wholePeriod : param('period')
    const pivot = { ...field('day'), bucket: 'month', cell: 'figure' }
    return {
        params: PARAMS.filter(({ id }) => id !== 'species'),
        filter: call('and', ...(isWhole ? [] : [inPeriod]), ...isOfParams),
        columns: [
            { id: 'species', ...field('animal', 'species') },
            { id: 'animal', ...animal },
            { id: 'kind', ...field('kind') },
            {
                id: 'figure',
                ...(figure[form as keyof typeof figure] ?? figure.total),
                ...drill(period),
            },
        ],
        groups: groups.map((id, i) => ({
            id,
            col: id,
            subtotals: chance(0.5),
            // The sections of a statement are fixed
            ...((i > 0 || !hasSections) &&
                chance(0.4) && { having: call('gt', sumGrams, { value: below(1500) }) }),
        })),
        ...(form.startsWith('pivot') && {
            pivot: { ...pivot, ...(form === 'pivot of the period' && { range: 'period' }) },
        }),
        ...(hasSections && {
            layout: [
                { section: 'hay', title: 'Hay', key: 'hay' },
                { section: 'fish', title: 'Fish', key: 'fish' },
                {
                    row: 'both',
                    label: 'Both',
                    formula: call('add', { subtotal: 'hay' }, { subtotal: 'fish' }),
                },
            ],
        }),
        // A group pick replaces the picked animals, so the report has none
        byGroup,
    }
}

function randomParams({ pick, chance, below }: Random, hasAnimals: boolean) {
    const range = { from: `2026-0${1 + below(3)}-${10 + below(9)}`, to: `2026-0${4 + below(3)}-15` }
    const period = pick([
        undefined,
        null,
        { preset: 'allDates' },
        { preset: 'thisQuarter' },
        range,
        range,
    ])
    const animals = pick([undefined, [], ['a1', 'a2', 'a3', 'a4', 'a5'], [{ group: 'hay' }, 'a7']])
    return {
        ...(period !== undefined && { period }),
        ...(hasAnimals && animals && { animals }),
        ...(chance(0.3) && { kind: pick(['hay', 'fish']) }),
    }
}

const farm = growFarm(randomOf(1))
const reader = { db: fillFarm(new DatabaseSync(':memory:'), farm), seen: seenOf(farm, randomOf(2)) }

const totals = new Map<string, unknown>()

/** The total of the other report. Many figures open it with the same params, so it runs one time for each set. */
async function totalWith(params: unknown) {
    const key = JSON.stringify(params)
    if (!totals.has(key)) {
        const opened = await runFarm(reader, target, { params: { ...Object(params) } })
        totals.set(key, opened.rows.at(-1)?.cells.grams)
    }
    return totals.get(key)
}

async function openAll(seed: number) {
    const random = randomOf(5000 + seed)
    const { byGroup, ...definition } = randomReport(random)
    const params = randomParams(random, !byGroup)
    const spec = loadFarm(definition, shipped)
    const { rows, columns } = await runFarm(reader, spec, { params, drillTargets })
    const drilled = columns.flatMap(({ id, drill }) => (drill ? [id] : []))
    const figures = rows.flatMap(({ kind, id: row, cells }) =>
        drilled.map(id => ({
            kind,
            row,
            id,
            figure: cells[id] ?? null,
            params: cells[`${id}@drill`],
        }))
    )
    const open = figures.filter(one => one.params !== undefined)
    for (const { row, id, figure, params: given } of open) {
        const total = await totalWith(given)
        if (total !== (figure ?? 0))
            throw new Error(
                JSON.stringify({ seed, row, id, figure, given, params, total, definition, columns })
            )
    }
    return { definition, open, figures }
}

test('the rows that a figure opens add up to the figure', async () => {
    let [opened, notZero] = [0, 0]
    for (let seed = 0; seed < 150; seed++) {
        const { open } = await openAll(seed)
        opened += open.length
        notZero += open.filter(({ figure }) => figure).length
        expect(open.filter(({ kind }) => kind !== 'group' && kind !== 'subtotal')).toEqual([])
    }
    expect(opened).toBeGreaterThan(1500)
    expect(notZero).toBeGreaterThan(1000)
}, 60_000)

const boundOfPeriod = (bound: 'from' | 'to') => ({ ...param('period'), bound })
const IN_PERIOD = ['2026-01-10 2026-01-31', '2026-02-01 2026-02-15']
const WHOLE_MONTHS = ['2026-01-01 2026-01-31', '2026-02-01 2026-02-28', '2026-03-01 2026-03-31']

test.each([
    ['the period', [param('period')], IN_PERIOD],
    ['its two bounds', [boundOfPeriod('from'), boundOfPeriod('to')], IN_PERIOD],
    [
        'a last day after the period',
        [boundOfPeriod('from'), call('addMonths', boundOfPeriod('to'), { value: 1 })],
        WHOLE_MONTHS,
    ],
    ['a fixed last day', [boundOfPeriod('from'), { value: '2026-03-20' }], WHOLE_MONTHS],
])('the days that a month of a pivot opens: %s', async (_name, limits, wanted) => {
    const range = { from: { pivotBound: 'from' }, to: { pivotBound: 'to' } }
    const [species] = GROUPS.species
    const drill = { report: TARGET, levels: { species }, pivotCells: { period: { range } } }
    const definition = {
        params: PARAMS,
        filter: call('between', field('day'), ...limits),
        columns: [
            { id: 'species', ...field('animal', 'species') },
            { id: 'figure', ...field('grams'), aggregate: 'sum', drill },
        ],
        groups: [{ id: 'species', col: 'species' }],
        pivot: { ...field('day'), bucket: 'month', cell: 'figure' },
    }
    const { rows } = await runFarm(reader, loadFarm(definition, shipped), {
        params: { period: { from: '2026-01-10', to: '2026-02-15' } },
        drillTargets,
    })
    const days = rows.flatMap(({ cells }) =>
        Object.values(cells).flatMap(cell => {
            const { period } = (cell ?? {}) as { period?: { from: string; to: string } }
            return period ? [`${period.from} ${period.to}`] : []
        })
    )
    expect([...new Set(days)].sort()).toEqual(wanted)
})

test('a group by an instant opens the day that the clock of the reader shows', async () => {
    const params = [{ id: 'on', type: 'date' }] as unknown as ParamDef[]
    const grams = { id: 'grams', ...field('grams'), aggregate: 'sum' }
    const definition = {
        columns: [
            { id: 'at', ...field('at') },
            { ...grams, drill: { report: TARGET, levels: { at: { on: { groupKey: 'at' } } } } },
        ],
        groups: [{ id: 'at', col: 'at' }],
    }
    // The meals are at 23:30 in UTC, so this clock shows the next day
    const options = { zone: { name: 'Zoo', changes: [[0, 60]] as [number, number][] } }
    const spec = loadFarm(definition, new Map([[TARGET, params]]))
    const { rows } = await runFarm(reader, spec, { options, drillTargets })
    const opened = loadFarm({
        params,
        filter: call('eq', field('at'), param('on')),
        columns: [{ id: 'kind', ...field('kind') }, grams],
    })
    const groups = rows.filter(({ kind, cells }) => kind === 'group' && cells.at !== null)
    expect(groups.length).toBeGreaterThan(20)
    for (const { cells } of groups) {
        const next = new Date(Number(cells.at) + 60 * 60_000).toISOString().slice(0, 10)
        expect(cells['grams@drill']).toEqual({ on: next })
        const answer = await runFarm(reader, opened, { options, params: { on: next } })
        expect(answer.rows.at(-1)?.cells.grams).toBe(cells.grams ?? 0)
    }
})

test('a figure whose report the reader cannot open has no link, and the run reads nothing for it', async () => {
    const { byGroup: _, ...definition } = randomReport(randomOf(5000))
    const spec = loadFarm(definition, shipped)
    for (const targets of [undefined, async () => new Map()]) {
        const answer = await runFarm(reader, spec, { drillTargets: targets })
        expect(answer.columns.length).toBeGreaterThan(0)
        expect(JSON.stringify(answer)).not.toContain('drill')
    }
})
