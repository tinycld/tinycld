// One export in each format, with values whose text depends on the engine: currencies, fractions, date-times and
// each kind of character. The test runs it in Node and in the engine of the server, and the bytes are the same.
import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { createCsvWriter } from '../csv'
import { createPdfWriter } from '../pdf'
import type { ExportWriter } from '../sheet'
import { createXlsxWriter } from '../xlsx'
import { row, typedRows, typedSheet } from './sheets'

const odd: ResultRow[] = [
    row('1', 'detail', 'tab\t"q", =x \u0001 🦁 עברית \ud800', {
        amount: 100.5,
        cur: 'EUR',
        share: 1.0000005,
    }),
    row('2', 'subtotal', 'Numbers', {
        amount: -9007199254740991,
        cur: 'qqq',
        share: 1234567.0000005,
    }),
    row('3', 'total', 'Total', { amount: 500, cur: 'ZOOX', at: '2026-11-01 07:30:00.000Z' }),
]

/** The files of the Excel file. The bytes of the zip are not the same: Node has another compressor than the server. */
function excelText(): ExportWriter {
    const encoder = new TextEncoder()
    const { files, write, finish } = createXlsxWriter(typedSheet())
    const before = files.flat().join('\n')
    return {
        write: batch => [...write(batch)].map(text => encoder.encode(text)),
        finish: notices => encoder.encode(finish(notices) + before),
    }
}

/** Each file as one line: its format, its size and the FNV-1a hash of its bytes. */
export function exportDigests(): string[] {
    const writers: [string, ExportWriter][] = [
        ['csv', createCsvWriter(typedSheet())],
        ['xlsx', excelText()],
        ['pdf', createPdfWriter(typedSheet(), { made: new Date(Date.UTC(2026, 10, 14, 22, 7)) })],
    ]
    return writers.map(([format, writer]) => {
        const notices = [{ code: 'mixedCurrency', message: '=One, 🦁.' }]
        const rows = [typedRows, odd].flatMap(batch => [...writer.write(batch)])
        const parts = [...rows, writer.finish(notices)]
        let hash = 0x811c9dc5
        let size = 0
        for (const part of parts) {
            size += part.length
            for (const byte of part) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
        }
        return `${format}:${size}:${hash}`
    })
}
