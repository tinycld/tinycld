import { TooLarge } from '@tinycld/core/server/internal/reports/packed'
import type { Notice, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, it } from 'vitest'
import { createPdfWriter, type PdfPage } from './pdf'
import type { ExportSheet } from './sheet'
import { joined } from './testing/joined'
import { row, sheetOf } from './testing/sheets'

const LOGO = 'data:image/png;base64,iVBORw0KGgo='
const page = (over: Partial<PdfPage> = {}): PdfPage => ({
    made: new Date(Date.UTC(2026, 10, 14, 22, 7)),
    color: '#123abc',
    logo: LOGO,
    ...over,
})

const rows: ResultRow[] = [
    row('g', 'group', 'Grain', {}, { expanded: true }),
    row('hay', 'detail', 'Hay', { amount: -500, share: 12.5 }, { depth: 1, section: 'g' }),
    row('clover', 'detail', 'Clover', { amount: 100, share: 2.5 }, { depth: 2, section: 'g' }),
    row('sub', 'subtotal', 'Sum of feed', { amount: -400 }, { section: 'g' }),
    row('margin', 'computed', 'Margin', { amount: 200 }),
    row('total', 'total', 'Grand total', { amount: -400 }),
]

const feeding = (over: Partial<ExportSheet> = {}) =>
    sheetOf({
        columns: [
            { id: 'name', label: 'Feed', type: 'text' },
            { id: 'amount', label: 'Amount', type: 'money', currency: 'USD' },
            { id: 'share', label: 'Share', type: 'percent' },
        ],
        defs: [
            { id: 'period', type: 'dateRange', label: 'Period' },
            {
                id: 'rows',
                type: 'choice',
                label: 'Rows',
                options: [{ value: 'nonzero', label: 'Non-zero' }],
            },
            {
                id: 'accounts',
                type: 'choice',
                label: 'Accounts',
                options: [{ value: 'all', label: 'All income accounts' }],
            },
        ],
        params: [
            { id: 'period', type: 'dateRange', from: '2026-01-01', to: '2026-03-31' },
            { id: 'rows', type: 'choice', value: 'nonzero' },
            { id: 'accounts', type: 'choice', value: 'all' },
        ],
        display: { ...sheetOf().display, negativeRed: true },
        ...over,
    })

const NOTICES: Notice[] = [
    { code: 'first', message: 'The first notice.' },
    { code: 'second', message: 'The second notice.' },
]

const htmlOf = (
    sheet = feeding(),
    batches: ResultRow[][] = [rows],
    over: Partial<PdfPage> = {},
    notices = NOTICES
) => new TextDecoder().decode(joined(createPdfWriter(sheet, page(over)), batches, notices))

const rowMarkup = (html: string, label: string) => {
    const found = (html.match(/<tr\b.*?<\/tr>/gs) ?? []).find(tr => tr.includes(label))
    if (!found) throw new Error(`no row holds ${label}`)
    return found
}

const styleOf = (html: string) => /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? ''

function inOrder(html: string, ...parts: string[]) {
    let at = 0
    for (const part of parts) {
        const found = html.indexOf(part, at)
        expect(found, part).toBeGreaterThanOrEqual(0)
        at = found + part.length
    }
}

describe('the HTML of the PDF', () => {
    it('has the header, the params line and the notices in order', () => {
        inOrder(
            htmlOf(),
            '<img class="logo" src="data:image/png;base64,',
            'Zoo Trust',
            'Feeding Costs',
            'January 1 – March 31, 2026',
            'Rows: Non-zero · Accounts: All income accounts',
            '<p class="notice">The first notice.</p>',
            '<p class="notice">The second notice.</p>',
            '<table'
        )
        expect(htmlOf()).not.toContain('Period:')
        expect(htmlOf(feeding(), [rows], { logo: undefined })).not.toContain('<img')
    })

    it('uses a valid brand color and logo only', () => {
        expect(styleOf(htmlOf())).toContain('#123abc')
        const bad = htmlOf(feeding(), [rows], {
            color: 'red;}body{display:none',
            logo: 'data:image/png;base64,x" onerror="y',
        })
        expect(bad).not.toContain('display:none')
        expect(bad).not.toContain('onerror')
        expect(styleOf(bad)).toContain('#0d9488')
    })

    it('has the zone line and the thousands line only when they apply', () => {
        expect(htmlOf()).not.toMatch(/Times in|Amounts in thousands/)
        const sheet = feeding()
        const html = htmlOf(
            {
                ...sheet,
                columns: [...sheet.columns, { id: 'at', label: 'At', type: 'datetime' }],
                display: { ...sheet.display, divideBy1000: true },
            },
            [rows]
        )
        expect(html).toContain('Times in Central Time')
        expect(html).toContain('Amounts in thousands')
    })

    it('gives rows their weights, rules and indents, and cells their text', () => {
        const html = htmlOf()
        expect(rowMarkup(html, 'Grain')).toContain('<tr class="semibold">')
        expect(rowMarkup(html, 'Margin')).toContain('<tr class="semibold">')
        expect(rowMarkup(html, 'Sum of feed')).toContain('<tr class="rule">')
        expect(rowMarkup(html, 'Grand total')).toContain('<tr class="rule-heavy">')
        expect(rowMarkup(html, 'Hay')).toMatch(/^<tr><td/)
        expect(rowMarkup(html, 'Grain')).toContain('<td class="text">Grain</td>')
        expect(rowMarkup(html, 'Clover')).toContain('padding-left: 28px')
        expect(rowMarkup(html, 'Hay')).toContain('<td class="red">-5.00</td>')
        expect(rowMarkup(html, 'Hay')).toContain('<td>12.5%</td>')
        expect(rowMarkup(html, 'Sum of feed')).toContain('-$4.00')
        const plain = htmlOf(feeding({ display: sheetOf().display }))
        expect(rowMarkup(plain, 'Hay')).not.toContain('red')
    })

    it('has tones and write-in cells, and no group figure', () => {
        const sheet = feeding({ subtotals: { groups: [{ subtotals: true }] } })
        const html = htmlOf(
            {
                ...sheet,
                columns: [
                    ...sheet.columns,
                    { id: 'counted', label: 'Counted', type: 'number', writeIn: true },
                ],
            },
            [
                [
                    row('g', 'group', 'Grain', { amount: -400 }, { expanded: true }),
                    row('hay', 'detail', 'Hay', {
                        amount: 500,
                        'amount@tone': 'warning',
                        share: 1,
                        'share@tone': 'muted',
                        counted: null,
                    }),
                ],
            ]
        )
        expect(rowMarkup(html, 'Hay')).toContain('<td class="tone-warning">5.00</td>')
        expect(rowMarkup(html, 'Hay')).toContain('<td class="tone-muted">1.0%</td>')
        expect(rowMarkup(html, 'Hay')).toContain('<td class="write-in"></td>')
        expect(rowMarkup(html, 'Grain')).not.toContain('4.00')
        expect(styleOf(html)).toMatch(/\.write-in\b[^{]*\{[^}]*border-bottom/)
    })

    it('has no link and escapes each text', () => {
        const sheet = feeding({ title: '<script>a</script>', heading: '"h" & <b>' })
        const html = htmlOf(sheet, [[row('1', 'detail', '<a href="x">\u0000', {})]])
        expect(html).not.toMatch(/<a[\s>]|<script|<b>/)
        expect(html).not.toContain('\u0000')
        expect(html).toContain('&lt;script&gt;a&lt;/script&gt;')
        expect(html).toContain('&quot;h&quot; &amp; &lt;b&gt;')
        expect(html).toContain('&lt;a href=&quot;x&quot;&gt;\ufffd')
    })

    it('writes the made-at text in the footer, in the zone of the reader', () => {
        // 22:07 UTC on November 14 is 16:07 in Chicago
        expect(styleOf(htmlOf())).toContain('content: "Nov 14, 2026, 16:07"')
        expect(styleOf(htmlOf())).toContain('counter(page) " of " counter(pages)')
    })

    it('is portrait for a narrow report; a wide one is landscape and repeats the label column', () => {
        expect(styleOf(htmlOf())).toContain('size: 612px 792px')
        const columns: ExportSheet['columns'] = [
            { id: 'name', label: 'Ledger line', type: 'text' },
            ...Array.from({ length: 30 }, (_, i) => ({
                id: `c${i}`,
                label: `Wide column heading ${i}`,
                type: 'text' as const,
            })),
        ]
        const cells = Object.fromEntries(
            Array.from({ length: 30 }, (_, i) => [`c${i}`, `a long cell value ${i}`])
        )
        const html = htmlOf(feeding({ columns }), [[row('1', 'detail', 'First', cells)]])
        expect(styleOf(html)).toContain('size: 792px 612px')
        const tables = html.match(/<table\b.*?<\/table>/gs) ?? []
        expect(tables.length).toBeGreaterThan(1)
        expect(
            tables.every(table => table.includes('Ledger line') && table.includes('First'))
        ).toBe(true)
        expect(tables[1]).toContain('<table class="next">')
        expect(html).toContain('a long cell value 29')
    })

    it('gives the label column its width, at most 240 pt', () => {
        const columns: ExportSheet['columns'] = [
            { id: 'name', label: 'Feed', type: 'text' },
            ...Array.from({ length: 8 }, (_, i) => ({
                id: `c${i}`,
                label: `C${i}`,
                type: 'text' as const,
            })),
        ]
        const cells = Object.fromEntries(
            Array.from({ length: 8 }, (_, i) => [`c${i}`, '($1,234,567.89)'])
        )
        const widthOf = (letters: number) =>
            /<th class="text" style="width: (\d+)px">/.exec(
                htmlOf(feeding({ columns }), [[row('1', 'detail', 'x'.repeat(letters), cells)]])
            )?.[1]
        expect(widthOf(50)).toBe('201')
        expect(widthOf(80)).toBe('240')
    })

    it('prints the empty text and no table for a report with no rows', () => {
        const html = htmlOf(feeding({ hasRows: false }), [
            [row('t', 'total', 'Total', { amount: 0 })],
        ])
        expect(html).toContain('<p class="empty">No rows for January 1 – March 31, 2026</p>')
        expect(html).not.toContain('<table')
        expect(htmlOf(feeding({ hasRows: false, emptyText: 'Nothing fed' }), [])).toContain(
            'Nothing fed'
        )
    })

    it('keeps the folds of the reader and joins the notices of one code', () => {
        const batches = [
            [row('g', 'group', 'Grain', {}, { expanded: false })],
            [row('c', 'computed', 'Inside', {}, { section: 'g' })],
        ]
        const notices = ['One.', 'Two.', 'One.'].map(message => ({ code: 'a', message }))
        // Only a layout has computed rows
        const sheet = feeding({ subtotals: { layout: [{}] } })
        const html = htmlOf(sheet, batches, {}, notices)
        expect(html).not.toContain('Inside')
        expect(html).toContain('<p class="notice">One. Two.</p>')
    })

    it('is refused when it is too large for the memory, in its rows and in its tables', () => {
        const long = row('d', 'detail', 'x'.repeat(5000), { amount: 1, share: 1 })
        const many = (count: number) => Array.from({ length: count }, () => long)
        expect(() => htmlOf(feeding(), [many(64)])).not.toThrow()
        expect(() => htmlOf(feeding(), [many(2000)])).toThrow(TooLarge)
        // The label is in each table, so the tables are larger than the rows
        const wide = Array.from({ length: 200 }, (_, i) => ({
            id: `c${i}`,
            label: 'A long heading of a column',
            type: 'text' as const,
        }))
        const [name] = feeding().columns
        const columns = name ? [name, ...wide] : []
        expect(() => htmlOf(feeding({ columns }), [many(64)])).toThrow(TooLarge)
    })
})
