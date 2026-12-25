import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
import type { ExportSheet } from '../sheet'

const HOUR = 3_600_000

/** America/Chicago in 2026, as a request sends a zone. */
export const CHICAGO: ExportSheet['reader']['zone'] = {
    name: 'America/Chicago',
    changes: [
        [0, -360],
        [Date.UTC(2026, 2, 8) + 8 * HOUR, -300],
        [Date.UTC(2026, 10, 1) + 7 * HOUR, -360],
    ],
}

export function sheetOf(over: Partial<ExportSheet> = {}): ExportSheet {
    return {
        title: 'Feeding Costs',
        heading: 'Zoo Trust',
        columns: [
            { id: 'name', label: 'Feed', type: 'text' },
            { id: 'amount', label: 'Amount', type: 'money', currency: 'USD' },
        ],
        twoCurrencies: new Set(),
        hasRows: true,
        subtotals: {},
        defs: [],
        params: [],
        labels: new Map(),
        specLines: [],
        notices: [],
        display: {
            divideBy1000: false,
            withoutCents: false,
            negative: 'minus',
            negativeRed: false,
            hidden: [],
        },
        reader: { zone: CHICAGO, zoneWords: 'Central Time', hour12: false },
        ...over,
    }
}

export function row(
    id: string,
    kind: ResultRow['kind'],
    label: string,
    cells: ResultRow['cells'] = {},
    rest: Partial<ResultRow> = {}
): ResultRow {
    return { id, kind, depth: 0, label, cells, ...rest }
}

/** A report of every cell type, with the number options all on (GO export_xlsx_test.go typedExport). */
export function typedSheet(over: Partial<ExportSheet> = {}): ExportSheet {
    return sheetOf({
        heading: 'Zoo Holdings',
        columns: [
            { id: 'name', label: 'Name', type: 'text' },
            { id: 'amount', label: 'Amount', type: 'money', currencyCell: 'cur' },
            { id: 'share', label: 'Share', type: 'percent' },
            { id: 'day', label: 'Day', type: 'date' },
            { id: 'at', label: 'At', type: 'datetime' },
            { id: 'ok', label: 'Ok', type: 'bool' },
            { id: 'month', label: 'Month', type: 'month' },
            { id: 'memo', label: 'Memo', type: 'text' },
        ],
        twoCurrencies: new Set(['amount']),
        defs: [
            { id: 'period', type: 'dateRange', label: 'Period' },
            {
                id: 'rows',
                type: 'choice',
                label: 'Rows',
                options: [{ value: 'all', label: 'All' }],
            },
        ],
        params: [
            { id: 'period', type: 'dateRange', from: '2026-01-01', to: '2026-03-31' },
            { id: 'rows', type: 'choice', value: 'all' },
        ],
        display: {
            divideBy1000: true,
            withoutCents: true,
            negative: 'parens',
            negativeRed: true,
            hidden: [],
        },
        ...over,
    })
}

export const LONG_MEMO = 'Long memo '.repeat(7)

export const typedRows: ResultRow[] = [
    row('g', 'group', 'Income', {}, { expanded: true }),
    row(
        'fees',
        'detail',
        'Fees',
        {
            amount: -123450,
            cur: 'USD',
            share: 12.5,
            day: '2026-03-04',
            at: '2026-03-04 22:07:00.000Z',
            ok: true,
            month: '2026-03',
            memo: '=SUM(A1)',
        },
        { depth: 1 }
    ),
    row('deep', 'detail', 'Deep', { amount: 1000, cur: 'EUR', memo: LONG_MEMO }, { depth: 2 }),
    row('refund', 'detail', '-Refund', { amount: -100, cur: 'USD' }),
    row('sub', 'subtotal', 'Total Income', { amount: 5000, cur: 'USD' }, { section: 'g' }),
    row('net', 'computed', 'Net margin per animal over the year', { amount: 100, cur: 'USD' }),
    row('total', 'total', 'Total', { amount: 5000, cur: 'USD' }),
]
