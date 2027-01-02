import { convert, files, log, type RouteContext } from 'ferrobase:server'
import { auditEvent, viaOf } from '@tinycld/core/server/audit'
import { type Logo, loadBranding } from '@tinycld/core/server/branding'
import { newTurn } from '@tinycld/core/server/internal/new-turn'
import { RouteRefused, refusalOf } from '@tinycld/core/server/internal/reports/answers'
import {
    type ReadDefinition,
    readDefinition,
} from '@tinycld/core/server/internal/reports/definition'
import { PastRows } from '@tinycld/core/server/internal/reports/engine/run/grouped'
import { createCsvWriter } from '@tinycld/core/server/internal/reports/export/csv'
import { createPdfWriter, type PdfPage } from '@tinycld/core/server/internal/reports/export/pdf'
import { type ExportRows, openExportRows } from '@tinycld/core/server/internal/reports/export/rows'
import type {
    ExportReader,
    ExportSheet,
    ExportWriter,
} from '@tinycld/core/server/internal/reports/export/sheet'
import { createXlsxWriter, xlsxBytes } from '@tinycld/core/server/internal/reports/export/xlsx'
import { TooLarge, TooManyChildRows } from '@tinycld/core/server/internal/reports/packed'
import {
    type ExportBody,
    exportBodySchema,
    readStreamedBody,
} from '@tinycld/core/server/internal/reports/request'
import { contentDisposition } from '@tinycld/core/server/internal/sharing/content-disposition'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { headerLinesOf } from '@tinycld/core/shared/internal/reports/definition/view'
import {
    type ExportFormat,
    exportFileName,
    exportFormatEntry,
} from '@tinycld/core/shared/internal/reports/export-format'
import { DEFAULT_DISPLAY } from '@tinycld/core/shared/internal/reports/format'

/** The most time until the first bytes. The server gives the full call more, for a client that reads slowly. */
export const EXPORT_MS = 60_000

interface Limit {
    readonly rows: number
    readonly message: string
    /** For fewer rows that still do not fit in the memory of the call. */
    readonly tooLarge: string
}

// The groups of a report are in the memory of the call, and its detail rows are not
const SHEET_TOO_LARGE = 'This report is too large to export. Choose a shorter period.'
const LIMITS: Record<ExportFormat, Limit> = {
    csv: {
        // No limit: the file goes out as the rows come
        rows: Number.MAX_SAFE_INTEGER,
        message: SHEET_TOO_LARGE,
        tooLarge: SHEET_TOO_LARGE,
    },
    xlsx: {
        // A sheet of Excel holds 1,048,576 rows, with the header block and the notices
        rows: 1_000_000,
        message:
            'This report has more than 1,000,000 rows, too many for an Excel sheet. Download CSV.',
        tooLarge: SHEET_TOO_LARGE,
    },
    pdf: {
        // About 220 pages with few columns. The converter of the server makes only two files at one time
        rows: 10_000,
        message: 'This report has more than 10,000 rows. Narrow the period or download CSV.',
        tooLarge: 'This report is too large for a PDF. Choose a shorter period or download CSV.',
    },
}

function dataUri({ logo, logoType }: Logo): string | undefined {
    if (!logo) return undefined
    const parts: string[] = []
    // A function takes a limited number of arguments
    for (let at = 0; at < logo.length; at += 8192) {
        parts.push(String.fromCharCode(...logo.subarray(at, at + 8192)))
    }
    return `data:${logoType};base64,${btoa(parts.join(''))}`
}

async function* partsOf<Part>(
    writer: ExportWriter<Part>,
    rows: ExportRows
): AsyncGenerator<Part, void> {
    for await (const batch of rows.rows()) yield* writer.write(batch)
    // A PDF makes its whole document here
    await newTurn()
    yield writer.finish(rows.notices())
}

type Bytes = AsyncGenerator<Uint8Array, void>

async function* fileOf(
    sheet: ExportSheet,
    format: ExportFormat,
    pageOf: () => PdfPage,
    rows: ExportRows
): Bytes {
    if (format === 'csv') yield* partsOf(createCsvWriter(sheet), rows)
    else if (format === 'xlsx') {
        const writer = createXlsxWriter(sheet)
        yield* xlsxBytes(writer.files, partsOf(writer, rows))
    } else {
        for await (const html of partsOf(createPdfWriter(sheet, pageOf()), rows)) {
            yield (await convert.file(html, { from: 'html', to: 'pdf' })).bytes
        }
    }
}

/** The bytes of the file in order. The end of it, also an early one, ends the read of the rows. */
async function* bytesOf(...args: Parameters<typeof fileOf>): Bytes {
    try {
        yield* fileOf(...args)
    } finally {
        await args[3].close()
    }
}

interface OpenFile {
    readonly name: string
    readonly count: number
    readonly first: Uint8Array
    readonly rest: Bytes
}

function readerOf({ options, hour12, zoneWords }: ExportBody): ExportReader {
    const zone = options.zone ?? { name: 'UTC', changes: [] }
    return { zone, hour12, zoneWords: zoneWords ?? zone.name }
}

/** Reads the report and makes the first bytes of its file, so an error up to here still has a status. */
export async function openFile(
    body: ExportBody,
    definition: ReadDefinition,
    ctx: RouteContext,
    signal: AbortSignal
): Promise<OpenFile> {
    const { format, params = {} } = body
    const { display, expand, collapse, expandAll, ...view } = body.options
    const isPdf = format === 'pdf'
    const reader = readerOf(body)
    const rows = await openExportRows(ctx, {
        definition,
        params,
        // A PDF is the page as the reader sees it; a sheet has each row
        options: isPdf ? { ...view, expand, collapse, expandAll } : { ...view, expandAll: true },
        mostRows: LIMITS[format].rows,
        ...(format !== 'csv' && { labelsFor: reader }),
        signal,
    })
    const { spec } = definition.spec.plan
    const { head, twoCurrencies, hasRows, labels } = rows
    const defs = spec.params ?? []
    const ofParams = new Set(defs.map(({ id }) => id))
    const brand = format === 'csv' ? null : await loadBranding({ db: ctx.db, files, log })
    const sheet: ExportSheet = {
        title: definition.title,
        heading: head.heading || brand?.name || '',
        columns: head.columns,
        twoCurrencies,
        hasRows,
        subtotals: { groups: spec.groups, layout: spec.layout },
        defs,
        params: head.params,
        labels,
        // The line of a param is in the text of the params
        specLines: headerLinesOf(spec, head)
            .filter(({ id }) => !ofParams.has(id))
            .map(({ text }) => text),
        emptyText: spec.emptyText,
        display: { ...DEFAULT_DISPLAY, ...display },
        reader,
    }
    const pageOf = () => ({
        made: new Date(),
        color: brand?.color,
        logo: brand ? dataUri(brand) : undefined,
    })
    const rest = bytesOf(sheet, format, pageOf, rows)
    const first = await rest.next()
    if (first.done) throw new Error('the file has no bytes')
    const { today } = body.options
    return {
        name: exportFileName({
            title: definition.title,
            defs,
            resolved: head.params,
            today,
            format,
        }),
        count: rows.count,
        first: first.value,
        rest,
    }
}

const notMade = (cause: unknown) => {
    const refused = new RouteRefused(500, 'server_error', 'Could not create the file.')
    refused.cause = cause
    return refused
}

export function refusedExport(error: unknown, format: ExportFormat, isGone: boolean): unknown {
    if (error instanceof PastRows) {
        return new RouteRefused(422, 'too_many_rows', LIMITS[format].message)
    }
    if (error instanceof TooManyChildRows) {
        return new RouteRefused(422, 'too_large', error.message)
    }
    if (error instanceof TooLarge) {
        return new RouteRefused(422, 'too_large', LIMITS[format].tooLarge)
    }
    const { refusal } = refusalOf(error, isGone)
    if (refusal.status === 408) {
        return new RouteRefused(408, refusal.code, 'The report took too long to export.')
    }
    return refusal.status === 500 ? notMade(error) : error
}

function streamOf({ first, rest }: OpenFile, { signal }: Request): ReadableStream<Uint8Array> {
    let next: Uint8Array | null = first
    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            if (next) {
                controller.enqueue(next)
                next = null
                return
            }
            try {
                const { value, done } = await rest.next()
                if (done) controller.close()
                else controller.enqueue(value)
            } catch (error) {
                if (!signal.aborted) {
                    log.error('reports.export', 'the file broke after its first bytes', {
                        error: String(error),
                    })
                }
                // The answer has its status, so only a broken stream tells the client that the file is not whole
                throw error
            }
        },
        async cancel() {
            await rest.return(undefined)
        },
    })
}

/** `POST /api/<package>/reports/export`: the whole report as a file, for the person who asks. */
export async function exportRoute(request: Request, ctx: RouteContext): Promise<Response> {
    const body = await readStreamedBody(request, exportBodySchema)
    const { format, reportId } = body
    const end = new AbortController()
    const signal = AbortSignal.any([request.signal, end.signal])
    let file: OpenFile | undefined
    let label: string | undefined
    try {
        file = await withinTime(EXPORT_MS, async () => {
            const definition = await readDefinition(request, ctx, body)
            label = definition.logLabel ?? undefined
            return openFile(body, definition, ctx, signal)
        })
        // Before the answer: nobody gets a file that the log does not have. Full authority: no client may write the log
        await auditEvent(ctx.admin.db, {
            key: null,
            verb: 'report.export',
            resourceType: 'core/reports',
            resourceId: reportId,
            label,
            actor: ctx.user.id,
            via: viaOf(ctx.session),
            metadata: { format, rows: file.count },
        })
    } catch (error) {
        // First the end of the file: after an abort, its open statement fails, and that error would hide this one
        await file?.rest.return(undefined)
        end.abort()
        throw refusedExport(error, format, request.signal.aborted)
    }
    const { mimeType } = exportFormatEntry(format)
    return new Response(streamOf(file, request), {
        headers: {
            'content-type': format === 'csv' ? `${mimeType}; charset=utf-8` : mimeType,
            'content-disposition': contentDisposition('attachment', file.name),
            'cache-control': 'no-store',
            // For an app at another address, which reads the name of the file
            'access-control-expose-headers': 'Content-Disposition',
        },
    })
}
