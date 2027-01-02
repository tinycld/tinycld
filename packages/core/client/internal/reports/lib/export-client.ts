import { FerrobaseError } from '@ferrobase/client'
import { isRecord } from '@tinycld/core/client/lib/errors'
import {
    type ServerFetch,
    refusalOf as serverRefusalOf,
} from '@tinycld/core/client/lib/server-fetch'
import { UserError } from '@tinycld/core/client/lib/user-error'
import type { ReportQuery } from '@tinycld/core/client/reports/lib/report-hosts'
import {
    readerHour12,
    readerTimeZone,
    timeZoneWords,
    zoneOf,
} from '@tinycld/core/shared/internal/reports/date-time'
import type { ExportFormat } from '@tinycld/core/shared/internal/reports/export-format'
import type { DisplayOptions } from '@tinycld/core/shared/internal/reports/format'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'
import { fileNameFromDisposition } from '@tinycld/core/shared/lib/file-naming'
import { OUT_OF_MEMORY, type RunBody, type RunOptions } from './run-client'
import type { ViewState } from './view-state'

// The export route of a package: the whole report as a file, made on the server with the view's state. The client never
// makes a file. The email routes send that file as an attachment.

// A PDF has parts of the fonts, so a report with Chinese, Japanese and Korean text can be too large only as a PDF
const tooLargeText = (format: ExportFormat) =>
    format === 'pdf'
        ? 'This report is too large for a PDF. Choose a shorter period or download CSV.'
        : 'This report is too large for a file. Choose a shorter period.'

/** The run's options as an export sends them: no page, and the reader's display. */
export type ExportOptions = Omit<RunOptions, 'cursor' | 'limit' | 'display'> & {
    display: DisplayOptions
}

export interface ExportRequest {
    reportId: string
    /** The source of the report. It gives the address of the route, and it is not sent. */
    source: string
    params: Record<string, unknown>
    options: ExportOptions
    /** The reader's clock, for the file's date-time cells and its "made at" line. */
    hour12: boolean
    /** The reader's zone in words ("Central Time"), for a file with date-times. The server has no names of zones. */
    zoneWords: string
    /** A package's params for the source (report-hosts). */
    query?: ReportQuery
}

type SavedRunBody = Extract<RunBody, { reportId: string }>

/**
 * The export request for the view's run body: the same params, folds, sort, day
 * and zone, the reader's display options and clock, and no paging (the server
 * reads every page itself).
 */
export function exportRequestOf(body: SavedRunBody, display: DisplayOptions): ExportRequest {
    const { cursor: _cursor, limit: _limit, display: _display, ...options } = body.options
    // The view's run body leaves the zone to runReport, which adds it when it sends.
    const zone = options.zone ?? zoneOf(readerTimeZone())
    return {
        reportId: body.reportId,
        source: body.source,
        params: body.params,
        options: { ...options, zone, display },
        hour12: readerHour12(),
        zoneWords: timeZoneWords(zone.name),
        ...(body.query ? { query: body.query } : {}),
    }
}

/**
 * The server refused the export, or failed; the message is the server's when it gave one. It is a `UserError`, so
 * `errorToString` shows that message.
 */
export class ExportRefusal extends UserError {
    readonly status: number

    constructor(status: number, message: string | undefined) {
        super(message || `The server answered ${status}.`)
        this.name = 'ExportRefusal'
        this.status = status
    }
}

const post = (body: unknown) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
})

const errorOf = (answer: unknown): Record<string, unknown> =>
    isRecord(answer) && isRecord(answer.error) ? answer.error : {}

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined)

/**
 * Asks the server for the file and reads its bytes (text would corrupt a PDF or an Excel file) and the name the server
 * gave it; `fallbackName` names it only when the header has no usable name.
 */
export async function fetchExport(
    serverFetch: ServerFetch,
    request: ExportRequest,
    format: ExportFormat,
    fallbackName = ''
): Promise<{ bytes: Uint8Array<ArrayBuffer>; fileName: string }> {
    const { source, ...sent } = request
    const response = await serverFetch(`/api/${packageOfSource(source)}/reports/export`, {
        ...post({ ...sent, format }),
        // The route only reads
        repeatable: true,
    })
    if (!response.ok) {
        const answer: unknown = await response.json().catch(() => null)
        const { code, message } = errorOf(answer)
        const text = code === OUT_OF_MEMORY ? tooLargeText(format) : textOf(message)
        throw new ExportRefusal(response.status, text)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    const named = fileNameFromDisposition(response.headers.get('Content-Disposition'))
    return { bytes, fileName: named ?? (fallbackName || `report.${format}`) }
}

const EXPORTABLE: ReadonlySet<ViewState> = new Set<ViewState>(['ready', 'empty'])

/** A report shown with rows, or with none (the file then holds its headings). */
export function canExport(state: ViewState): boolean {
    return EXPORTABLE.has(state)
}

/**
 * The Export button, its rows and "Email report…" are disabled while a file is
 * prepared, while writes are unavailable (offline), for a report that cannot be
 * exported, with no request, and while a changed run loads: the view then still
 * shows the last result, whose period names the file, so the name and the file
 * would differ.
 */
export function isExportDisabled(input: {
    isPreparing: boolean
    writesAvailable: boolean
    state: ViewState
    hasRequest: boolean
    isUpdating: boolean
}): boolean {
    return (
        input.isPreparing ||
        !input.writesAvailable ||
        !canExport(input.state) ||
        !input.hasRequest ||
        input.isUpdating
    )
}

export interface ReportEmail {
    to: string[]
    cc: string[]
    subject: string
    message: string
}

/**
 * Sends the report's file as an email. A refusal is a `FerrobaseError` with the message of the server, and with the field
 * that it is about, which the form shows there.
 */
export async function sendReportEmail(
    serverFetch: ServerFetch,
    request: ExportRequest,
    format: ExportFormat,
    email: ReportEmail
): Promise<{ sent: boolean; recipients: number; refused?: string[] }> {
    // Only a route of the package of the source can read its collections
    const { source, ...sent } = request
    const response = await serverFetch(
        `/api/${packageOfSource(source)}/reports/email`,
        post({ ...sent, format, ...email })
    )
    if (!response.ok) {
        const answer: unknown = await response
            .clone()
            .json()
            .catch(() => null)
        const { code, message, field } = errorOf(answer)
        if (typeof field === 'string') {
            throw new FerrobaseError(textOf(code) ?? 'rejected', textOf(message) ?? '', undefined, {
                field,
            })
        }
        throw await serverRefusalOf(response, 'The email was not sent.')
    }
    return response.json()
}

/** Whether the server can send a report email. */
export async function fetchEmailStatus(serverFetch: ServerFetch): Promise<{ canSend: boolean }> {
    const response = await serverFetch('/api/core/reports/email-status')
    if (!response.ok) throw await serverRefusalOf(response, 'The status of email is not known.')
    return response.json()
}

/** Export is offered for a saved report in the main view, when it is not being edited. */
export function exportOffered(input: {
    isSaved: boolean
    isEditing: boolean
    isMainView: boolean
}): boolean {
    return input.isSaved && !input.isEditing && input.isMainView
}
