import { describe, expect, it } from 'vitest'
import { createCsvWriter, csvGuard, csvLine } from './csv'
import { joined } from './testing/joined'
import { row, sheetOf } from './testing/sheets'

const text = (value: string) => ({ kind: 'text' as const, text: value })
const amount = (value: string) => ({ kind: 'money' as const, text: value })
const BOM = '\ufeff'

describe('a line', () => {
    it('keeps a text that starts a formula as text', () => {
        expect(csvLine([text('=HYPERLINK("http://x")'), amount('-5.00')])).toBe(
            '"\'=HYPERLINK(""http://x"")",-5.00\r\n'
        )
        expect(csvLine([text('-5')])).toBe("'-5\r\n")
    })

    it.each([
        ['=SUM(A1)', "'=SUM(A1)"],
        ['+1', "'+1"],
        ['-2', "'-2"],
        ['@keeper', "'@keeper"],
        ['\tTab', "'\tTab"],
        ['\rCR', "'\rCR"],
        ['\n=1+1', "'\n=1+1"],
        ['Leo', 'Leo'],
        ['', ''],
        ['a=b', 'a=b'],
        [' =x', ' =x'],
        ["'quoted", "'quoted"],
    ])('guards %j', (input, out) => {
        expect(csvGuard(input)).toBe(out)
    })

    it.each([
        ['a,b', '"a,b"'],
        ['say "x"', '"say ""x"""'],
        ['a\nb', '"a\r\nb"'],
        ['a\rb', '"a\r\nb"'],
        ['a\r\nb', '"a\r\nb"'],
        [' lead', '" lead"'],
        ['\\.', '"\\."'],
        ['emoji 🦁 עברית', 'emoji 🦁 עברית'],
    ])('quotes %j as Go does', (input, out) => {
        expect(csvLine([text(input)])).toBe(`${out}\r\n`)
    })
})

describe('a file', () => {
    it('names the currency of a mixed column and reads it from the row', () => {
        const sheet = sheetOf({
            columns: [
                { id: 'name', label: 'Note', type: 'text' },
                { id: 'cost', label: 'Cost', type: 'money', currencyCell: 'cur' },
            ],
            twoCurrencies: new Set(['cost']),
        })
        const file = joined(createCsvWriter(sheet), [
            [row('1', 'detail', 'eur', { cost: 1234, cur: 'EUR' })],
            [
                row('2', 'detail', 'f1', { cost: 1000, cur: 'USD' }),
                row('3', 'detail', 'none', { cost: null }),
                row('t', 'total', 'Total', { cost: -5, cur: 'USD' }),
            ],
        ])
        expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(file)).toBe(
            `${BOM}Note,Cost,Cost currency\r\neur,12.34,EUR\r\nf1,10.00,USD\r\nnone,,\r\nTotal,-0.05,USD\r\n`
        )
    })

    it('guards a heading and a currency that a user wrote', () => {
        const sheet = sheetOf({
            columns: [
                { id: 'name', label: '=a', type: 'text' },
                {
                    id: 'p',
                    label: 'p',
                    type: 'money',
                    currencyCell: 'cur',
                    mixedCurrency: true,
                    pivot: { cell: 'c', key: 'k', labelType: 'text', labelValue: '@b' },
                },
            ],
        })
        const file = joined(createCsvWriter(sheet), [
            [row('1', 'detail', 'x', { p: 100, cur: '=c' })],
        ])
        expect(new TextDecoder().decode(file)).toBe("'=a,'@b,'@b currency\r\nx,1.00,'=c\r\n")
    })

    it('is its heading line alone for a report with no rows', () => {
        const sheet = sheetOf({ hasRows: false })
        const file = joined(createCsvWriter(sheet), [[row('t', 'total', 'Total', { amount: 0 })]])
        expect(new TextDecoder().decode(file)).toBe('Feed,Amount\r\n')
        expect(new TextDecoder().decode(joined(createCsvWriter(sheet), []))).toBe('Feed,Amount\r\n')
    })

    it('has the notices as its last lines, after an empty one', () => {
        const file = joined(
            createCsvWriter(sheetOf()),
            [[row('1', 'detail', 'Hay', { amount: 100 })]],
            [
                { code: 'a', message: 'One, two.' },
                { code: 'b', message: '=x' },
            ]
        )
        expect(new TextDecoder().decode(file)).toBe(
            'Feed,Amount\r\nHay,1.00\r\n\r\n"One, two."\r\n\'=x\r\n'
        )
    })

    it('leaves out a hidden column, a write-in cell, a group figure and the label cell', () => {
        const sheet = sheetOf({
            columns: [
                { id: 'name', label: 'Feed', type: 'text' },
                { id: 'again', label: 'Again', type: 'text' },
                { id: 'gone', label: 'Gone', type: 'text' },
                { id: 'amount', label: 'Amount', type: 'money', currency: 'USD' },
                { id: 'counted', label: 'Counted', type: 'number', writeIn: true },
            ],
            display: { ...sheetOf().display, hidden: ['gone', 'name'] },
            subtotals: { groups: [{ subtotals: true }] },
        })
        const file = joined(createCsvWriter(sheet), [
            [
                row('g', 'group', 'G', { amount: 100 }, { expanded: true }),
                row(
                    'd',
                    'detail',
                    'Hay',
                    {
                        again: 'Hay',
                        gone: 'no',
                        amount: 100,
                        counted: null,
                        'amount@tone': 'danger',
                    },
                    { labelColumn: 'again' }
                ),
            ],
        ])
        expect(new TextDecoder().decode(file)).toBe(
            'Feed,Again,Amount,Counted\r\nG,,,\r\nHay,,1.00,\r\n'
        )
    })
})
