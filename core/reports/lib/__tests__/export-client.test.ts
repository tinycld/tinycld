import { describe, expect, it, vi } from 'vitest'
import { isTwelveHour } from '../date-time'
import {
    canExport,
    type ExportFormat,
    ExportRefusal,
    exportFileName,
    exportOffered,
    exportRequestOf,
    fetchExport,
    isExportDisabled,
    sendReportEmail,
} from '../export-client'
import fixture from '../fixtures/format-cases.json'
import type { DisplayOptions } from '../format'
import type { RunBody } from '../run-client'
import type { ParamDef } from '../spec'
import type { ResolvedParam } from '../types'

const send = vi.fn()
const serverFetch = vi.fn()
vi.mock('@tinycld/core/lib/pocketbase', () => ({
    pb: {
        send: (...args: unknown[]) => send(...args),
        buildURL: (path: string) => `https://host${path}`,
        authStore: { token: 'tok' },
    },
}))
vi.mock('@tinycld/core/lib/server-fetch', () => ({
    serverFetch: (...args: unknown[]) => serverFetch(...args),
}))

const DISPLAY: DisplayOptions = {
    divideBy1000: false,
    withoutCents: false,
    negative: 'minus',
    negativeRed: false,
    hidden: [],
}

// The file name list is the one the Go suite runs (export_format_test.go), so the
// name the dialog shows and the name of the file the server sends cannot differ.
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

describe('exportRequestOf', () => {
    const body: RunBody = {
        reportId: 'rpt000000000001',
        params: {
            period: { from: '2026-01-01', to: '2026-03-31' },
            teams: ['team00000000001'],
        },
        options: {
            expand: [['north']],
            expandAll: true,
            collapse: [['north', 'team00000000001']],
            cursor: 'next-page-cursor',
            limit: 200,
            sort: [{ col: 'amount', dir: 'desc' }],
            today: '2026-11-16',
            timeZone: 'Asia/Tokyo',
        },
    }
    const display: DisplayOptions = {
        divideBy1000: true,
        withoutCents: true,
        negative: 'parens',
        negativeRed: true,
        hidden: ['cost'],
    }

    it('carries the view state, adds the display options and the clock, and drops the paging', () => {
        const deviceHour12 = isTwelveHour(
            new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions()
        )
        const request = exportRequestOf(body, display)
        expect(request).toEqual({
            reportId: 'rpt000000000001',
            params: {
                period: { from: '2026-01-01', to: '2026-03-31' },
                teams: ['team00000000001'],
            },
            options: {
                expand: [['north']],
                expandAll: true,
                collapse: [['north', 'team00000000001']],
                sort: [{ col: 'amount', dir: 'desc' }],
                today: '2026-11-16',
                timeZone: 'Asia/Tokyo',
                display: {
                    divideBy1000: true,
                    withoutCents: true,
                    negative: 'parens',
                    negativeRed: true,
                    hidden: ['cost'],
                },
            },
            hour12: deviceHour12,
        })
        expect(request.options).not.toHaveProperty('cursor')
        expect(request.options).not.toHaveProperty('limit')
    })
})

describe('ExportRefusal', () => {
    it("takes the server's message", () => {
        const refusal = new ExportRefusal(
            422,
            'This report has more than 5,000 rows. Narrow the period or download CSV.'
        )
        expect(refusal).toBeInstanceOf(Error)
        expect(refusal.status).toBe(422)
        expect(refusal.message).toBe(
            'This report has more than 5,000 rows. Narrow the period or download CSV.'
        )
    })

    it('names the status when the server sent no message', () => {
        const refusal = new ExportRefusal(500, undefined)
        expect(refusal.status).toBe(500)
        expect(refusal.message).toBe('The server answered 500.')
    })
})

describe('canExport', () => {
    it.each([
        ['ready', true],
        ['empty', true],
        ['loading', false],
        ['error', false],
        ['timeout', false],
        ['no-access', false],
        ['incomplete', false],
        ['missing', false],
        ['invalid', false],
    ] as const)('%s → %s', (state, expected) => {
        expect(canExport(state)).toBe(expected)
    })
})

// The menu and "Email report…" cannot be pressed while a changed run loads: the
// view still shows the last result, whose period names the file.
describe('isExportDisabled', () => {
    const OPEN = {
        isPreparing: false,
        writesAvailable: true,
        state: 'ready',
        hasRequest: true,
        isUpdating: false,
    } as const

    it('is enabled for a shown report with a request, online, at rest', () => {
        expect(isExportDisabled(OPEN)).toBe(false)
        expect(isExportDisabled({ ...OPEN, state: 'empty' })).toBe(false)
    })

    it.each([
        ['while the run is updating', { isUpdating: true }],
        ['while a file is prepared', { isPreparing: true }],
        ['offline', { writesAvailable: false }],
        ['with no request', { hasRequest: false }],
        ['while the report loads', { state: 'loading' }],
        ['for an invalid report', { state: 'invalid' }],
    ] as const)('is disabled %s', (_name, change) => {
        expect(isExportDisabled({ ...OPEN, ...change })).toBe(true)
    })
})

describe('exportOffered', () => {
    it.each([
        ['a saved report, not edited, in the main view', true, false, true, true],
        ['a draft', false, false, true, false],
        ['a report being edited', true, true, true, false],
        ['the drill panel', true, false, false, false],
    ] as const)('%s → %s', (_name, isSaved, isEditing, isMainView, expected) => {
        expect(exportOffered({ isSaved, isEditing, isMainView })).toBe(expected)
    })
})

describe('a package query', () => {
    const body = {
        reportId: 'r1',
        params: {},
        options: { today: '2026-12-07' },
        query: { pen: 'north' },
    }
    it('carries the run body query into the export request', () => {
        expect(exportRequestOf(body, DISPLAY).query).toEqual({ pen: 'north' })
    })
    it('sends the export query on the URL and not in the body', async () => {
        serverFetch.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }))
        await fetchExport(exportRequestOf(body, DISPLAY), 'csv')
        const [url, init] = serverFetch.mock.calls.at(-1) ?? []
        expect(url).toBe('https://host/api/reports/export?pen=north')
        expect(JSON.parse(init.body)).not.toHaveProperty('query')
    })
    it('sends the email query on the URL', async () => {
        send.mockResolvedValueOnce({ sent: true, recipients: 1 })
        await sendReportEmail(exportRequestOf(body, DISPLAY), 'csv', {
            to: ['a@example.com'],
            cc: [],
            subject: 's',
            message: '',
        })
        const [path, init] = send.mock.calls.at(-1) ?? []
        expect(path).toBe('/api/reports/email?pen=north')
        expect(init.body).not.toHaveProperty('query')
    })
})
