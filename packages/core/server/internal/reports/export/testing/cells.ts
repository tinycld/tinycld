// The cells of the sheet of a written Excel file, for the tests.
import type { Notice, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { SHEET_FILE, type XlsxWriter } from '../xlsx'
import { partsOf } from './joined'
import { unzip } from './unzip'

export interface ReadCell {
    value: string | number | boolean | null
    style: number
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#13': '\r' }

const textOf = (xml: string) =>
    xml.replace(/&(amp|lt|gt|quot|#13);/g, (_, name: string) => ENTITIES[name] ?? '')

function cellValue(type: string | undefined, body: string): ReadCell['value'] {
    if (type === 'inlineStr') return textOf(/<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1] ?? '')
    const raw = /<v>(.*?)<\/v>/.exec(body)?.[1]
    if (raw === undefined) return null
    return type === 'b' ? raw === '1' : Number(raw)
}

export const readSheet = (file: Uint8Array) => sheetOfFiles(unzip(file))

/** The sheet of a writer that takes these batches, with no zip. */
export function writtenSheet(
    { files, ...writer }: XlsxWriter,
    ...rows: [batches: readonly (readonly ResultRow[])[], notices?: readonly Notice[]]
) {
    return sheetOfFiles(new Map([...files, [SHEET_FILE, partsOf(writer, ...rows).join('')]]))
}

function sheetOfFiles(files: ReadonlyMap<string, string>) {
    const xml = files.get(SHEET_FILE) ?? ''
    const styles = files.get('xl/styles.xml') ?? ''
    const cells = new Map<string, ReadCell>()
    for (const match of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const [, ref = '', attributes = '', body = ''] = match
        const type = /t="(\w+)"/.exec(attributes)?.[1]
        const style = Number(/s="(\d+)"/.exec(attributes)?.[1] ?? 0)
        cells.set(ref, { value: cellValue(type, body), style })
    }
    const xfs = [
        ...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '').matchAll(/<xf [^>]*>/g),
    ]
    const codes = new Map(
        [...styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map(m => [
            Number(m[1]),
            textOf(m[2] ?? ''),
        ])
    )
    const BUILT_IN: Record<number, string> = { 0: '', 4: '#,##0.00', 9: '0%', 10: '0.00%' }
    const styleOf = (ref: string) => {
        const xf = xfs[cells.get(ref)?.style ?? 0]?.[0] ?? ''
        const of = (name: string) => Number(new RegExp(`${name}="(\\d+)"`).exec(xf)?.[1] ?? 0)
        const format = of('numFmtId')
        return {
            isBold: of('fontId') === 1,
            rule: ['', 'thin', 'medium'][of('borderId')],
            format: codes.get(format) ?? BUILT_IN[format],
        }
    }
    return { xml, cells, styleOf, files, value: (ref: string) => cells.get(ref)?.value ?? null }
}
