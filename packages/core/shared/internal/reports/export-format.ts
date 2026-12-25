// The formats of the file of a report and its name, for the client and the server: the name that the dialog shows is the
// name of the file.
import { isIsoDay } from './dates'
import type { ParamDef } from './definition/schema'
import { firstDateParam } from './params'
import type { ResolvedParam } from './types'

export type ExportFormat = 'pdf' | 'xlsx' | 'csv'

export interface ExportFormatEntry {
    format: ExportFormat
    /** The format's name, as the email dialog's "Attach as" lists it. */
    label: string
    menuLabel: string
    mimeType: string
}

const FORMATS: readonly ExportFormatEntry[] = [
    { format: 'pdf', label: 'PDF', menuLabel: 'Download PDF', mimeType: 'application/pdf' },
    {
        format: 'xlsx',
        label: 'Excel',
        menuLabel: 'Download Excel',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    { format: 'csv', label: 'CSV', menuLabel: 'Download CSV', mimeType: 'text/csv' },
]

/**
 * The formats in the order the Export menu lists them. The route makes a PDF too, but the converter of the server does not
 * make the pages of one yet, so nobody can choose it.
 */
export const EXPORT_FORMATS = FORMATS.filter(({ format }) => format !== 'pdf')

export function exportFormatEntry(format: ExportFormat): ExportFormatEntry {
    const entry = FORMATS.find(e => e.format === format)
    if (!entry) throw new Error(`Unknown export format ${format}`)
    return entry
}

const MAX_FILE_NAME_CHARS = 80
// The spaces: those of ASCII, U+0085, U+00A0 and each Z character.
const SPACE = /[\t\n\v\f\r \u0085\p{Z}]/u
// Letters, marks and decimal digits of each script.
const KEPT = /[\p{L}\p{M}\p{Nd}]/u

/** The name part of exportFileName. */
function fileNameStem(title: string): string {
    let stem = ''
    let dash = false
    for (const ch of title.toLowerCase()) {
        if (SPACE.test(ch) || ch === '-') {
            dash = true
        } else if (KEPT.test(ch)) {
            if (dash && stem !== '') stem += '-'
            dash = false
            stem += ch
        }
    }
    const cut = Array.from(stem).slice(0, MAX_FILE_NAME_CHARS).join('')
    const trimmed = cut.replace(/^-+|-+$/g, '')
    return trimmed === '' ? 'report' : trimmed
}

/** The date part of exportFileName. */
function fileNameDate(
    defs: readonly ParamDef[],
    resolved: readonly ResolvedParam[],
    today: string
): string {
    const period = firstDateParam(defs)
    if (!period) return today
    const r = resolved.find(p => p.id === period.id)
    if (!r || r.unset) return today
    const day = typeof r.value === 'string' ? r.value : ''
    if (period.type === 'dateRange' && r.from && r.to) return `${r.from}-to-${r.to}`
    if (period.type === 'asOf' && isIsoDay(day)) return `as-of-${day}`
    if (period.type === 'date' && isIsoDay(day)) return day
    return today
}

/**
 * The file's name, with the cases in fixtures/format-cases.json: the title in lower case, words joined by "-", every
 * character but letters, marks, digits and "-" removed, at most 80 characters ("report" when nothing is left); then the
 * period, the as-of day, the single day, or the reader's day; then the format's extension.
 */
export function exportFileName(input: {
    title: string
    defs: readonly ParamDef[]
    resolved: readonly ResolvedParam[]
    today: string
    format: ExportFormat
}): string {
    const date = fileNameDate(input.defs, input.resolved, input.today)
    return `${fileNameStem(input.title)}-${date}.${input.format}`
}
