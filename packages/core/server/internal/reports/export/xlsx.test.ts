import { describe, expect, it } from 'vitest'
import { writtenSheet } from './testing/cells'
import { row, sheetOf, typedRows, typedSheet } from './testing/sheets'
import { createXlsxWriter, sheetName } from './xlsx'

const typed = () => writtenSheet(createXlsxWriter(typedSheet()), [typedRows])
// name, amount, amount currency, share, day, at, ok, month, memo
const day = (serial: number) => new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString()

describe('the Excel file', () => {
    it('writes an amount as a number', () => {
        const sheet = writtenSheet(createXlsxWriter(sheetOf()), [
            [row('1', 'detail', 'x', { amount: 123450 })],
        ])
        expect(sheet.xml).toContain('<v>1234.5</v>')
    })

    it('has the header block, an empty row and the frozen headings', () => {
        const sheet = typed()
        expect(['A1', 'A2', 'A3', 'A4', 'A5'].map(sheet.value)).toEqual([
            'Zoo Holdings',
            'Feeding Costs',
            'January 1 – March 31, 2026',
            'Rows: All',
            null,
        ])
        expect(['A1', 'A2', 'A3'].map(ref => sheet.styleOf(ref).isBold)).toEqual([
            true,
            true,
            false,
        ])
        expect(['A6', 'B6', 'C6', 'D6'].map(sheet.value)).toEqual([
            'Name',
            'Amount',
            'Amount currency',
            'Share',
        ])
        expect(sheet.styleOf('A6').isBold).toBe(true)
        expect(sheet.xml).toContain(
            '<pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/>'
        )
    })

    it('puts the lines of the report under the period, and the headings move down', () => {
        const sheet = writtenSheet(createXlsxWriter(typedSheet({ specLines: ['For: Ann'] })), [
            typedRows,
        ])
        expect([sheet.value('A4'), sheet.value('A5'), sheet.value('A7')]).toEqual([
            'For: Ann',
            'Rows: All',
            'Name',
        ])
        expect(sheet.xml).toContain('<pane ySplit="7" topLeftCell="A8"')
    })

    it('types each cell, and no text is a formula', () => {
        const sheet = typed()
        expect(sheet.value('B8')).toBe(-1234.5)
        expect(sheet.styleOf('B8').format).toBe('#,##0.00')
        expect(sheet.value('C8')).toBe('USD')
        expect(sheet.value('D8')).toBe(0.125)
        expect(sheet.styleOf('D8').format).toBe('0.0%')
        expect(day(sheet.value('E8') as number)).toBe('2026-03-04T00:00:00.000Z')
        expect(sheet.styleOf('E8').format).toBe('yyyy-mm-dd')
        // 22:07 UTC is 16:07 on a Chicago wall clock
        expect(day((sheet.value('F8') as number) + 1e-9).slice(0, 16)).toBe('2026-03-04T16:07')
        expect(sheet.styleOf('F8').format).toBe('yyyy-mm-dd hh:mm')
        expect(sheet.value('G8')).toBe(true)
        expect(sheet.value('H8')).toBe('Mar 2026')
        expect(sheet.value('I8')).toBe('=SUM(A1)')
        expect(sheet.xml).not.toContain('<f>')
        expect(sheet.value('A9')).toBe('    Deep')
        expect(sheet.value('A10')).toBe('-Refund')
        expect(sheet.value('C9')).toBe('EUR')
    })

    it('makes group, subtotal, computed and total rows bold, with a rule over the sums', () => {
        const sheet = typed()
        const bold = [7, 8, 9, 10, 11, 12, 13].map(n => sheet.styleOf(`A${n}`).isBold)
        expect(bold).toEqual([true, false, false, false, true, true, true])
        // An empty cell of such a row has the style too
        expect(sheet.styleOf('I11')).toMatchObject({ isBold: true, rule: 'thin' })
        expect(sheet.styleOf('B13')).toMatchObject({
            isBold: true,
            rule: 'medium',
            format: '#,##0.00',
        })
        expect(sheet.styleOf('A8').rule).toBe('')
    })

    it('fits the column widths to the headings and the values, from 8 to 60', () => {
        const widths = [...typed().xml.matchAll(/<col min="(\d+)" max="\1" width="(\d+)"/g)].map(
            m => Number(m[2])
        )
        expect(widths).toHaveLength(9)
        expect(widths[8]).toBe(60)
        expect(widths[6]).toBe(8)
        expect(widths[0]).toBe('Net margin per animal over the year'.length + 2)
    })

    it('has the same cells when the rows come in batches', () => {
        const batches = typedRows.map(one => [one])
        const sheet = writtenSheet(createXlsxWriter(typedSheet()), [[], ...batches, []])
        expect([...sheet.cells]).toEqual([...typed().cells])
    })

    it('prints the empty text under the headings of an empty report', () => {
        const sheet = writtenSheet(createXlsxWriter(sheetOf({ hasRows: false })), [])
        expect([sheet.value('A6'), sheet.value('B6'), sheet.value('A7')]).toEqual([
            'Feed',
            'Amount',
            'No rows',
        ])
        const own = writtenSheet(
            createXlsxWriter(sheetOf({ hasRows: false, emptyText: 'Nothing fed' })),
            []
        )
        expect(own.value('A7')).toBe('Nothing fed')
    })

    it('has the notices below the table, after an empty row', () => {
        const notices = [
            { code: 'a', message: 'One.' },
            { code: 'b', message: 'Two.' },
        ]
        const sheet = writtenSheet(
            createXlsxWriter(sheetOf()),
            [[row('1', 'detail', 'Hay', { amount: 100 })]],
            notices
        )
        const cells = (sheet: ReturnType<typeof writtenSheet>) =>
            ['A7', 'A8', 'A9', 'A10', 'A11'].map(sheet.value)
        expect(cells(sheet)).toEqual(['Hay', null, 'One.', 'Two.', null])
        const empty = writtenSheet(createXlsxWriter(sheetOf({ hasRows: false })), [], notices)
        expect(cells(empty)).toEqual(['No rows', null, 'One.', 'Two.', null])
    })

    it('is valid XML for each character, and cuts a text at 32,767', () => {
        const memo = 'a<b>&"c\td\ne\r\u0001\u000b\ufffe\ud800 _x0041_x0042_ 🦁 עברית'
        const long = `${'x'.repeat(32_766)}🦁tail`
        const sheet = writtenSheet(createXlsxWriter(sheetOf()), [
            [row('1', 'detail', memo), row('2', 'detail', long)],
        ])
        expect(sheet.value('A7')).toBe(
            'a<b>&"c\td\ne\r_x0001__x000B__xFFFE_\ufffd _x005F_x0041_x005F_x0042_ 🦁 עברית'
        )
        expect(sheet.value('A8')).toBe('x'.repeat(32_766))
        // The characters that XML 1.0 refuses
        const refused = [...sheet.xml].filter(ch => {
            const code = ch.codePointAt(0) ?? 0
            return (
                (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
                code === 0xfffe ||
                code === 0xffff
            )
        })
        expect(refused).toEqual([])
    })

    // Each one alone: a text with none of them has a short way
    it.each([
        ['&', '&amp;'],
        ['<', '&lt;'],
        ['>', '&gt;'],
        ['"', '&quot;'],
        ['\r', '&#13;'],
        ['\u0001', '_x0001_'],
        ['\ufffe', '_xFFFE_'],
        ['\ud800', '\ufffd'],
        ['_x000A_', '_x005F_x000A_'],
        ['\t\n🦁ע', '\t\n🦁ע'],
    ])('writes a text with %j', (text, xml) => {
        const sheet = writtenSheet(createXlsxWriter(sheetOf()), [[row('1', 'detail', `a${text}b`)]])
        expect(sheet.xml).toContain(`<t xml:space="preserve">a${xml}b</t>`)
    })

    it.each([
        [`a/b\\c?d*e[f]g:${'x'.repeat(26)}`, `abcdefg${'x'.repeat(24)}`],
        ['History', 'Report'],
        ['HISTORY', 'Report'],
        ['History:', 'Report'],
        ["'quoted'", 'quoted'],
        ['  ', 'Report'],
        [`${'x'.repeat(30)}🦁`, 'x'.repeat(30)],
    ])('names the sheet of %j', (title, name) => {
        expect(sheetName(title)).toBe(name)
    })

    it('escapes the name of the sheet', () => {
        const sheet = writtenSheet(createXlsxWriter(sheetOf({ title: 'A & "B" <C>' })), [])
        expect(sheet.files.get('xl/workbook.xml')).toContain(
            'name="A &amp; &quot;B&quot; &lt;C&gt;"'
        )
    })
})
