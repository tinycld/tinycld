import { describe, expect, it } from 'vitest'
import type { ParamDef } from './definition/schema'
import {
    EXPORT_FORMATS,
    type ExportFormat,
    exportFileName,
    exportFormatEntry,
} from './export-format'
import fixture from './fixtures/format-cases.json'
import type { ResolvedParam } from './types'

// One list of file names for the client and the server, so the name that the dialog shows and the name of the file that
// the server sends cannot differ.
type FileNameCase = {
    name: string
    title: string
    defs: ParamDef[]
    params: ResolvedParam[]
    today: string
    ext: ExportFormat
    text: string
}

const fileNames = (fixture as unknown as { fileNames: FileNameCase[] }).fileNames

describe('exportFileName', () => {
    it('has cases to run', () => {
        expect(fileNames.map(c => c.ext)).toEqual(expect.arrayContaining(['pdf', 'xlsx', 'csv']))
    })

    it.each(fileNames.map(c => [c.name, c] as const))('%s', (_name, c) => {
        expect(
            exportFileName({
                title: c.title,
                defs: c.defs,
                resolved: c.params,
                today: c.today,
                format: c.ext,
            })
        ).toBe(c.text)
    })
})

describe('exportFormatEntry', () => {
    it('gives the type of each format', () => {
        expect(exportFormatEntry('csv').mimeType).toBe('text/csv')
        expect(exportFormatEntry('pdf').mimeType).toBe('application/pdf')
    })
})

describe('EXPORT_FORMATS', () => {
    it('has no PDF until the server makes the pages of one', () => {
        expect(EXPORT_FORMATS.map(({ format }) => format)).toEqual(['xlsx', 'csv'])
    })
})
