import type { AS_OF_PRESETS, RANGE_PRESETS } from '@tinycld/core/shared/internal/reports/params'
import { describe, expect, test } from 'vitest'
import {
    checkParamDefs,
    dayOfPreset,
    type Period,
    rangeOfPreset,
    resolvedParams,
    resolveParams,
} from './params'
import { Refused } from './problems'
import type { ParamDef } from './schema'

const at = (today: string, fiscalStart: number): Period => ({ today, fiscalStart })
const JULY = at('2026-08-15', 7)
const JANUARY = at('2026-02-10', 1)
// The day is before the first month of the fiscal year, so that year began in the calendar year before
const FEBRUARY = at('2026-02-10', 7)
const MARCH = at('2026-01-15', 3)

function refusalOf(run: () => unknown): string {
    try {
        run()
    } catch (error) {
        if (error instanceof Refused) return `${error.path}: ${error.message}`
        throw error
    }
    return 'accepted'
}

describe('the days of a preset', () => {
    test.each<[(typeof RANGE_PRESETS)[number], Period, string, string]>([
        ['today', JULY, '2026-08-15', '2026-08-15'],
        ['thisMonth', JULY, '2026-08-01', '2026-08-31'],
        ['thisMonthToDate', JULY, '2026-08-01', '2026-08-15'],
        ['thisQuarter', JULY, '2026-07-01', '2026-09-30'],
        ['thisQuarterToDate', JULY, '2026-07-01', '2026-08-15'],
        ['thisFiscalYear', JULY, '2026-07-01', '2027-06-30'],
        ['thisFiscalYearToDate', JULY, '2026-07-01', '2026-08-15'],
        ['lastMonth', JULY, '2026-07-01', '2026-07-31'],
        ['lastQuarter', JULY, '2026-04-01', '2026-06-30'],
        ['lastFiscalYear', JULY, '2025-07-01', '2026-06-30'],
        ['last12Months', JULY, '2025-08-01', '2026-07-31'],
        ['thisQuarter', JANUARY, '2026-01-01', '2026-03-31'],
        ['lastMonth', JANUARY, '2026-01-01', '2026-01-31'],
        ['lastFiscalYear', JANUARY, '2025-01-01', '2025-12-31'],
        ['lastQuarter', JANUARY, '2025-10-01', '2025-12-31'],
        ['thisMonth', FEBRUARY, '2026-02-01', '2026-02-28'],
        ['thisFiscalYear', FEBRUARY, '2025-07-01', '2026-06-30'],
        ['thisFiscalYearToDate', FEBRUARY, '2025-07-01', '2026-02-10'],
        ['thisQuarter', FEBRUARY, '2026-01-01', '2026-03-31'],
        ['lastQuarter', FEBRUARY, '2025-10-01', '2025-12-31'],
        ['lastFiscalYear', FEBRUARY, '2024-07-01', '2025-06-30'],
        ['last12Months', FEBRUARY, '2025-02-01', '2026-01-31'],
        ['thisFiscalYear', MARCH, '2025-03-01', '2026-02-28'],
        ['thisQuarter', MARCH, '2025-12-01', '2026-02-28'],
        ['lastQuarter', MARCH, '2025-09-01', '2025-11-30'],
        ['lastFiscalYear', MARCH, '2024-03-01', '2025-02-28'],
        ['lastMonth', MARCH, '2025-12-01', '2025-12-31'],
        ['last12Months', MARCH, '2025-01-01', '2025-12-31'],
        ['thisMonth', at('2028-02-10', 1), '2028-02-01', '2028-02-29'],
        ['allDates', JULY, '', ''],
    ])('%s on %o is %s to %s', (preset, period, from, to) => {
        expect(rangeOfPreset(preset, period)).toEqual({ from, to })
    })

    test('a calendar year does not depend on the fiscal year', () => {
        for (const today of ['2026-11-21', '2026-01-01', '2026-12-31']) {
            for (const start of [1, 7, 12]) {
                const period = at(today, start)
                expect(rangeOfPreset('thisCalendarYear', period)).toEqual({
                    from: '2026-01-01',
                    to: '2026-12-31',
                })
                expect(rangeOfPreset('lastCalendarYear', period)).toEqual({
                    from: '2025-01-01',
                    to: '2025-12-31',
                })
            }
        }
    })

    test.each<[(typeof AS_OF_PRESETS)[number], Period, string]>([
        ['today', JULY, '2026-08-15'],
        ['endOfLastMonth', JULY, '2026-07-31'],
        ['endOfLastQuarter', JULY, '2026-06-30'],
        ['endOfLastFiscalYear', JULY, '2026-06-30'],
        ['endOfLastMonth', FEBRUARY, '2026-01-31'],
        ['endOfLastQuarter', FEBRUARY, '2025-12-31'],
        ['endOfLastFiscalYear', FEBRUARY, '2025-06-30'],
        ['endOfLastMonth', MARCH, '2025-12-31'],
        ['endOfLastQuarter', MARCH, '2025-11-30'],
        ['endOfLastFiscalYear', MARCH, '2025-02-28'],
    ])('%s on %o is %s', (preset, period, day) => {
        expect(dayOfPreset(preset, period)).toBe(day)
    })
})

const FOOD = [
    { value: 'hay', label: 'Hay' },
    { value: 'fish', label: 'Fish' },
]
const PARAMS: ParamDef[] = [
    { id: 'period', type: 'dateRange', default: { preset: 'thisMonth' } },
    { id: 'asOf', type: 'asOf' },
    { id: 'kind', type: 'choice', options: FOOD },
    { id: 'kinds', type: 'choice', multiple: true, options: FOOD },
    { id: 'note', type: 'text' },
    { id: 'min', type: 'number' },
]
const AUGUST = at('2026-08-15', 1)

describe('the values of a run', () => {
    test('a posted value, else the default, else none', () => {
        const posted = {
            asOf: { preset: 'endOfLastMonth' },
            kinds: ['fish', 'hay'],
            min: 2.5,
            note: 'x',
        }
        const values = resolveParams(PARAMS, posted, AUGUST)
        expect(Object.fromEntries(values)).toEqual({
            period: { type: 'dateRange', from: '2026-08-01', to: '2026-08-31' },
            asOf: { type: 'asOf', day: '2026-07-31' },
            kind: { type: 'choice', unset: true },
            kinds: { type: 'choice', list: ['fish', 'hay'], groups: [] },
            note: { type: 'text', text: 'x' },
            min: { type: 'number', number: 2.5 },
        })
        expect(resolvedParams(PARAMS, values)).toEqual([
            { id: 'period', type: 'dateRange', from: '2026-08-01', to: '2026-08-31' },
            { id: 'asOf', type: 'asOf', value: '2026-07-31' },
            { id: 'kind', type: 'choice', unset: true },
            { id: 'kinds', type: 'choice', list: ['fish', 'hay'] },
            { id: 'note', type: 'text', value: 'x' },
            { id: 'min', type: 'number', value: 2.5 },
        ])
    })

    test.each<[string, Omit<ParamDef, 'id'>, unknown, object]>([
        [
            'a range',
            { type: 'dateRange' },
            { from: '2026-03-01', to: '2026-03-31' },
            { from: '2026-03-01', to: '2026-03-31' },
        ],
        ['a day', { type: 'date' }, '2026-05-05', { day: '2026-05-05' }],
        ['today', { type: 'date' }, { preset: 'today' }, { day: '2026-08-15' }],
        [
            'null, which clears the default',
            { type: 'choice', options: FOOD, default: 'hay' },
            null,
            { unset: true },
        ],
        ['an empty list', { type: 'choice', multiple: true, options: FOOD }, [], { unset: true }],
        ['cents', { type: 'amount' }, 1250, { cents: 1250, currency: '' }],
        [
            'cents of a currency',
            { type: 'amount' },
            { amount: 1250, currency: 'EUR' },
            { cents: 1250, currency: 'EUR' },
        ],
    ])('%s', (_name, def, value, wanted) => {
        const values = resolveParams([{ id: 'p', ...def }], { p: value }, AUGUST)
        expect(values.get('p')).toEqual({ type: def.type, ...wanted })
    })

    test.each([
        ['color', 'red', 'the report has no param "color"'],
        ['constructor', 'red', 'the report has no param "constructor"'],
        ['asOf', '2026-02-30', 'a date is YYYY-MM-DD'],
        ['asOf', '1899-12-31', 'a date is YYYY-MM-DD'],
        ['asOf', { preset: 'thisMonth' }, 'the value is a date or a preset: '],
        ['period', { preset: 'thisCalendarDecade' }, 'the preset is one of '],
        ['period', { from: '2026-02-01', to: '2026-01-01' }, 'from must be on or before to'],
        ['period', { from: '2026-02-01' }, 'a date range is '],
        ['kind', 'meat', "the value is one of the param's options"],
        ['kinds', 'hay', "the value is a list of the param's options"],
        ['note', 'x'.repeat(501), 'the value is text of at most 500 characters'],
        ['min', '2', 'the value is a number'],
    ])('%s refuses %j', (id, value, message) => {
        const refusal = refusalOf(() => resolveParams(PARAMS, { [id]: value }, AUGUST))
        expect(refusal).toContain(`params.${id}: ${message}`)
    })
})

const teams = (groupLabel: string, hasGroup = true): ParamDef => ({
    id: 'teams',
    type: 'choice',
    multiple: true,
    optionsFrom: {
        source: 'zoo.teams',
        value: [{ field: 'id' }],
        label: [{ field: 'name' }],
        group: hasGroup ? [{ field: 'region' }] : undefined,
        groupLabel,
    },
})
const basis = (header: string): ParamDef => ({
    id: 'basis',
    type: 'choice',
    header,
    options: FOOD,
    default: 'hay',
})
const text = (id: string): ParamDef => ({ id, type: 'text' })

describe('the params of a definition', () => {
    test.each<[string, ParamDef[]]>([
        ['each type', PARAMS],
        ['a text for a group', [teams('All {group} teams')]],
        ['a header', [basis('{label} basis')]],
        [
            'a header of more than one choice',
            [{ ...basis('Feed: {label}'), multiple: true, default: undefined }],
        ],
        [
            'a header of a choice from a source',
            [{ ...teams('All {group}'), header: 'Teams: {label}' }],
        ],
    ])('%s is accepted', (_name, defs) => {
        expect(refusalOf(() => checkParamDefs(defs))).toBe('accepted')
    })

    test.each<[string, ParamDef[], string]>([
        ['an id twice', [text('a'), text('a')], 'params.1.id: a param needs a unique id'],
        ['a choice with no options', [{ id: 'a', type: 'choice' }], 'params.0.options: a choice'],
        ['a text with options', [{ ...text('a'), options: FOOD }], 'params.0: only a choice param'],
        [
            'an unknown preset as the default',
            [{ id: 'a', type: 'dateRange', default: { preset: 'someday' } }],
            'params.0.default: the preset is one of',
        ],
        [
            'a text for a group with no group',
            [teams('All {group} teams', false)],
            "params.0.optionsFrom.groupLabel: a group pick's text needs optionsFrom.group",
        ],
        [
            'a text for a group with no name of it',
            [teams('Every team')],
            "params.0.optionsFrom.groupLabel: a group pick's text names the group with {group}",
        ],
        [
            'a long text for a group',
            [teams(`{group}${'x'.repeat(200)}`)],
            "params.0.optionsFrom.groupLabel: a group pick's text has at most 200",
        ],
        [
            'a header of a text',
            [basis('{label}'), { ...text('note'), header: '{label}' }],
            'params.1.header: only a choice param has a header line',
        ],
        [
            'a header with no name of the choice',
            [{ ...teams('All {group}'), header: 'Teams' }],
            'params.0.header: a header line names the chosen options with {label}',
        ],
        [
            '21 params',
            Array.from({ length: 21 }, (_, i) => text(`p${i}`)),
            'params: a report has at most 20 params',
        ],
    ])('%s is refused', (_name, defs, refusal) => {
        expect(refusalOf(() => checkParamDefs(defs))).toContain(refusal)
    })
})
