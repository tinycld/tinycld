import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import { DEFAULT_DISPLAY } from '@tinycld/core/shared/internal/reports/format'
import { PARAM_KEY_PREFIX, paramKey } from '@tinycld/core/shared/internal/reports/param-key'
import { type ParamValue, rangeValue } from '@tinycld/core/shared/internal/reports/params'
import type { ResultColumn } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, it } from 'vitest'
import {
    clearedDrillKeys,
    DRILL_KEY,
    DRILL_PREFIX,
    decodeSort,
    encodeSort,
    FROM_KEY,
    nextSort,
    parseViewOptions,
    RECORD_KEY,
    reportLink,
    SORT_KEY,
    serializeViewOptions,
    sortChipLabel,
    sortChipText,
    sortChoices,
    type ViewOptions,
    paramKey as viewUrlParamKey,
    PARAM_KEY_PREFIX as viewUrlPrefix,
} from './view-url'

const PERIOD: ParamDef = { id: 'period', type: 'dateRange', default: { preset: 'thisMonth' } }
const KINDS: ParamDef = {
    id: 'kinds',
    type: 'choice',
    multiple: true,
    options: [
        { value: 'a,b', label: 'A or B' },
        { value: 'c', label: 'C' },
    ],
}
const NAME: ParamDef = { id: 'name', type: 'text' }
const MIN: ParamDef = { id: 'min', type: 'number' }
const DEFS = [PERIOD, KINDS, NAME, MIN]

describe('the view URL', () => {
    // A package builds a report link in Node from param-key, which imports nothing;
    // view-url gives the same key.
    it('keys a param as param-key does', () => {
        expect(viewUrlParamKey).toBe(paramKey)
        expect(viewUrlPrefix).toBe(PARAM_KEY_PREFIX)
        expect(paramKey('statement')).toBe('p-statement')
        expect(
            serializeViewOptions([NAME], {
                params: { name: { kind: 'text', text: 'x' } },
                display: DEFAULT_DISPLAY,
                sort: null,
            })
        ).toHaveProperty(paramKey('name'), 'x')
    })

    it('round-trips params and display options', () => {
        const options: ViewOptions = {
            params: {
                period: { kind: 'range', from: '2026-01-01', to: '2026-03-31' },
                kinds: { kind: 'choice', values: ['a,b', 'c'] },
                name: { kind: 'text', text: 'Acme & Co' },
                min: { kind: 'number', number: 2.5 },
            },
            display: {
                divideBy1000: true,
                withoutCents: false,
                negative: 'parens',
                negativeRed: true,
                hidden: ['cost', 'cost.p0'],
            },
            sort: { col: 'cost', dir: 'desc' },
        }
        const search = serializeViewOptions(DEFS, options)
        expect(search).toMatchObject({
            'p-period': '2026-01-01..2026-03-31',
            div1000: '1',
            negative: 'parens',
            red: '1',
            hide: 'cost,cost.p0',
            s: 'cost:desc',
        })
        expect(parseViewOptions(DEFS, search)).toEqual(options)
    })

    it('writes nothing for defaults, so a clean link stays clean', () => {
        const search = serializeViewOptions(DEFS, {
            params: { period: { kind: 'preset', preset: 'thisMonth' } },
            display: DEFAULT_DISPLAY,
            sort: null,
        })
        expect(Object.values(search).every(value => value === undefined)).toBe(true)
        expect(Object.keys(search)).toEqual(
            expect.arrayContaining(['p-period', 'p-kinds', 'div1000', 'hide', 's'])
        )
    })

    it('falls back to the default for a value the report no longer offers', () => {
        const parsed = parseViewOptions(DEFS, {
            'p-period': 'endOfLastMonth',
            'p-kinds': '["gone"]',
            'p-min': 'many',
            negative: 'sideways',
            div1000: 'yes',
            hide: 'cost,<script>',
            s: 'cost:sideways',
        })
        expect(parsed.params).toEqual({})
        expect(parsed.display).toEqual({ ...DEFAULT_DISPLAY, hidden: ['cost'] })
        expect(parsed.sort).toBeNull()
    })

    it('reads a preset by name and refuses a backwards range', () => {
        expect(parseViewOptions(DEFS, { 'p-period': 'lastQuarter' }).params.period).toEqual({
            kind: 'preset',
            preset: 'lastQuarter',
        })
        expect(parseViewOptions(DEFS, { 'p-period': '2026-03-31..2026-01-01' }).params).toEqual({})
    })

    it('writes an amount as the amount and its currency', () => {
        const BUDGET: ParamDef = { id: 'b', type: 'amount' }
        const budget = { kind: 'amount', cents: 150000, currency: 'USD' } as const
        const parsed = parseViewOptions([BUDGET], { 'p-b': '1500.00 USD' })
        expect(parsed.params.b).toEqual(budget)
        expect(serializeViewOptions([BUDGET], parsed)['p-b']).toBe('1500.00 USD')
        expect(parseViewOptions([BUDGET], { 'p-b': '12' }).params.b).toEqual({
            kind: 'amount',
            cents: 1200,
            currency: '',
        })
        expect(
            serializeViewOptions([BUDGET], {
                params: { b: { kind: 'amount', cents: 1200, currency: '' } },
                display: DEFAULT_DISPLAY,
                sort: null,
            })['p-b']
        ).toBe('12.00')
        for (const bad of ['12 usd', '12.345 USD', 'USD', '1 2 USD', ''])
            expect(parseViewOptions([BUDGET], { 'p-b': bad }).params).toEqual({})
    })

    it('keeps a whole group picked from a source in the address', () => {
        const TEAMS: ParamDef = {
            id: 'teams',
            type: 'choice',
            multiple: true,
            optionsFrom: {
                source: 's',
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
                group: [{ field: 'region' }],
            },
        }
        const picked: ParamValue = { kind: 'choice', values: ['a1'], groups: ['north'] }
        const search = serializeViewOptions([TEAMS], {
            params: { teams: picked },
            display: DEFAULT_DISPLAY,
            sort: null,
        })
        expect(search['p-teams']).toBe('["a1",{"group":"north"}]')
        expect(parseViewOptions([TEAMS], search).params.teams).toEqual(picked)
    })

    it('builds a full link the reader can copy', () => {
        const link = reportLink('https://acme.example', 'r1', DEFS, {
            params: { name: { kind: 'text', text: 'Acme' } },
            display: DEFAULT_DISPLAY,
            sort: null,
        })
        expect(link).toBe('https://acme.example/a/reports/r1?p-name=Acme')
    })

    it('reads a sort as <column>:<asc|desc> and ignores any other shape', () => {
        expect(SORT_KEY).toBe('s')
        expect(parseViewOptions(DEFS, { s: 'amount:desc' }).sort).toEqual({
            col: 'amount',
            dir: 'desc',
        })
        expect(parseViewOptions(DEFS, { s: 'amount_q1.p0:asc' }).sort).toEqual({
            col: 'amount_q1.p0',
            dir: 'asc',
        })
        for (const bad of ['amount', 'amount:up', ':asc', 'amount:asc:desc', '<b>:asc', ''])
            expect(decodeSort(bad)).toBeNull()
        expect(decodeSort(undefined)).toBeNull()
        expect(encodeSort({ col: 'amount', dir: 'asc' })).toBe('amount:asc')
    })

    it('writes the sort, and leaves it out with none', () => {
        const sorted = serializeViewOptions(DEFS, {
            params: {},
            display: DEFAULT_DISPLAY,
            sort: { col: 'amount', dir: 'desc' },
        })
        expect(sorted.s).toBe('amount:desc')
        const plain = serializeViewOptions(DEFS, {
            params: {},
            display: DEFAULT_DISPLAY,
            sort: null,
        })
        expect('s' in plain).toBe(true)
        expect(plain.s).toBeUndefined()
    })

    it('keeps the sort in a copied link', () => {
        const link = reportLink('https://acme.example', 'r1', DEFS, {
            params: {},
            display: DEFAULT_DISPLAY,
            sort: { col: 'amount', dir: 'desc' },
        })
        expect(link).toBe('https://acme.example/a/reports/r1?s=amount%3Adesc')
    })

    it('reads All dates from the address', () => {
        expect(parseViewOptions(DEFS, { 'p-period': 'allDates' }).params.period).toEqual({
            kind: 'preset',
            preset: 'allDates',
        })
    })
})

describe('nextSort', () => {
    // A heading press cycles ascending → descending → the report's own order.
    it('cycles a column ascending, descending, then off', () => {
        const asc = nextSort(null, 'amount')
        expect(asc).toEqual({ col: 'amount', dir: 'asc' })
        const desc = nextSort(asc, 'amount')
        expect(desc).toEqual({ col: 'amount', dir: 'desc' })
        expect(nextSort(desc, 'amount')).toBeNull()
    })

    it('starts another column ascending', () => {
        expect(nextSort({ col: 'amount', dir: 'desc' }, 'customer')).toEqual({
            col: 'customer',
            dir: 'asc',
        })
        expect(nextSort({ col: 'amount', dir: 'asc' }, 'customer')).toEqual({
            col: 'customer',
            dir: 'asc',
        })
    })
})

describe('sort choices', () => {
    const columns: ResultColumn[] = [
        { id: 'customer', label: 'Customer', type: 'text', sortable: true },
        { id: 'balance', label: 'Balance', type: 'money', currency: 'USD' },
        { id: 'amount', label: 'Amount', type: 'money', currency: 'USD', sortable: true },
    ]

    it('offers the report order, then each sortable column both ways', () => {
        expect(sortChoices(columns, DEFAULT_DISPLAY)).toEqual([
            { key: 'none', label: 'Report order', sort: null },
            {
                key: 'customer-asc',
                label: 'Customer, ascending',
                sort: { col: 'customer', dir: 'asc' },
            },
            {
                key: 'customer-desc',
                label: 'Customer, descending',
                sort: { col: 'customer', dir: 'desc' },
            },
            { key: 'amount-asc', label: 'Amount, ascending', sort: { col: 'amount', dir: 'asc' } },
            {
                key: 'amount-desc',
                label: 'Amount, descending',
                sort: { col: 'amount', dir: 'desc' },
            },
        ])
    })

    it('names the sort in the chip', () => {
        expect(sortChipText(columns, DEFAULT_DISPLAY, null)).toBe('Sort')
        expect(sortChipText(columns, DEFAULT_DISPLAY, { col: 'amount', dir: 'desc' })).toBe(
            'Sort: Amount ↓'
        )
        expect(sortChipText(columns, DEFAULT_DISPLAY, { col: 'gone', dir: 'asc' })).toBe('Sort')
    })

    it('names the sort in words for a screen reader, not by its arrow', () => {
        expect(sortChipLabel(columns, DEFAULT_DISPLAY, null)).toBe('Sort')
        expect(sortChipLabel(columns, DEFAULT_DISPLAY, { col: 'amount', dir: 'desc' })).toBe(
            'Sort: Amount, descending'
        )
        expect(sortChipLabel(columns, DEFAULT_DISPLAY, { col: 'amount', dir: 'asc' })).toBe(
            'Sort: Amount, ascending'
        )
        expect(sortChipLabel(columns, DEFAULT_DISPLAY, { col: 'gone', dir: 'asc' })).toBe('Sort')
    })
})

describe('two report views on one route (D4)', () => {
    const DEFS: ParamDef[] = [{ id: 'period', type: 'dateRange', default: { preset: 'thisMonth' } }]
    const SEARCH = {
        'p-period': 'lastMonth',
        s: 'amount:asc',
        [DRILL_KEY]: 'r2',
        'd.p-period': '2026-03-01..2026-03-31',
        'd.s': 'amount:desc',
        'd.hide': 'cost',
        [FROM_KEY]: 'r0',
    }

    it('names its keys', () => {
        expect([FROM_KEY, DRILL_KEY, DRILL_PREFIX]).toEqual(['from', 'd', 'd.'])
    })

    it('reads only the prefixed keys under the prefix', () => {
        const drill = parseViewOptions(DEFS, SEARCH, DRILL_PREFIX)
        expect(drill.params.period).toEqual(rangeValue('2026-03-01', '2026-03-31'))
        expect(drill.sort).toEqual({ col: 'amount', dir: 'desc' })
        expect(drill.display.hidden).toEqual(['cost'])
    })

    it('never reads a prefixed key without the prefix', () => {
        const main = parseViewOptions(DEFS, SEARCH)
        expect(main.params.period).toEqual({ kind: 'preset', preset: 'lastMonth' })
        expect(main.sort).toEqual({ col: 'amount', dir: 'asc' })
        expect(main.display.hidden).toEqual([])
    })

    it('writes only prefixed keys under the prefix', () => {
        const written = serializeViewOptions(
            DEFS,
            parseViewOptions(DEFS, SEARCH, DRILL_PREFIX),
            DRILL_PREFIX
        )
        expect(Object.keys(written).every(key => key.startsWith(DRILL_PREFIX))).toBe(true)
        expect(written['d.p-period']).toBe('2026-03-01..2026-03-31')
        expect(written['d.s']).toBe('amount:desc')
    })

    it('clears every drill key and leaves the others', () => {
        // toStrictEqual: toEqual ignores undefined keys, so it would pass a clear that clears nothing.
        expect(clearedDrillKeys(SEARCH)).toStrictEqual({
            d: undefined,
            'd.p-period': undefined,
            'd.s': undefined,
            'd.hide': undefined,
        })
    })

    it('copies a link with no from, d or d. key', () => {
        // Both views are copied: the drill panel's options must not write a drill key either.
        const mainLink = reportLink('https://x.test', 'r1', DEFS, parseViewOptions(DEFS, SEARCH))
        const drillLink = reportLink(
            'https://x.test',
            'r1',
            DEFS,
            parseViewOptions(DEFS, SEARCH, DRILL_PREFIX)
        )
        for (const link of [mainLink, drillLink]) {
            const query = new URL(link).searchParams
            expect(
                [...query.keys()].filter(
                    key =>
                        key === FROM_KEY ||
                        key === DRILL_KEY ||
                        key === RECORD_KEY ||
                        key.startsWith(DRILL_PREFIX)
                )
            ).toEqual([])
        }
        expect(new URL(mainLink).searchParams.get('p-period')).toBe('lastMonth')
        expect(new URL(drillLink).searchParams.get('p-period')).toBe('2026-03-01..2026-03-31')
    })

    it('names the record key', () => {
        expect(RECORD_KEY).toBe('dr')
    })

    it('clears the record panel with the drill keys (one side surface, R7)', () => {
        expect(clearedDrillKeys({ dr: 'x', d: 'r', other: '1' })).toStrictEqual({
            dr: undefined,
            d: undefined,
        })
    })

    it('copies a link with no dr, whatever the route holds', () => {
        const search = { ...SEARCH, dr: 'gizmos/history/c/1' }
        const link = new URL(
            reportLink('https://x.test', 'r1', DEFS, parseViewOptions(DEFS, search))
        )
        expect(link.searchParams.has('dr')).toBe(false)
        expect(link.searchParams.get('p-period')).toBe('lastMonth')
    })
})
