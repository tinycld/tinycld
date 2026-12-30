import { isTwelveHour, zoneOf } from '@tinycld/core/shared/internal/reports/date-time'
import type { DisplayOptions } from '@tinycld/core/shared/internal/reports/format'
import { describe, expect, it } from 'vitest'
import {
    canExport,
    ExportRefusal,
    exportOffered,
    exportRequestOf,
    fetchEmailStatus,
    fetchExport,
    isExportDisabled,
    sendReportEmail,
} from './export-client'
import { fakeReportsServer, refusedAnswer } from './fake-reports-server'
import type { RunBody } from './run-client'

const DISPLAY: DisplayOptions = {
    divideBy1000: false,
    withoutCents: false,
    negative: 'minus',
    negativeRed: false,
    hidden: [],
}

describe('exportRequestOf', () => {
    const body: RunBody = {
        reportId: 'rpt000000000001',
        source: 'zoo.animals',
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
            zone: zoneOf('Asia/Tokyo'),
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
            source: 'zoo.animals',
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
                zone: zoneOf('Asia/Tokyo'),
                display: {
                    divideBy1000: true,
                    withoutCents: true,
                    negative: 'parens',
                    negativeRed: true,
                    hidden: ['cost'],
                },
            },
            hour12: deviceHour12,
            zoneWords: 'Japan Standard Time',
        })
        expect(request.options).not.toHaveProperty('cursor')
        expect(request.options).not.toHaveProperty('limit')
    })
})

describe('ExportRefusal', () => {
    it("takes the server's message", () => {
        const refusal = new ExportRefusal(
            422,
            'This report has more than 10,000 rows. Narrow the period or download CSV.'
        )
        expect(refusal).toBeInstanceOf(Error)
        expect(refusal.status).toBe(422)
        expect(refusal.message).toBe(
            'This report has more than 10,000 rows. Narrow the period or download CSV.'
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

const REQUEST = exportRequestOf(
    {
        reportId: 'r1',
        source: 'zoo.animals',
        params: {},
        options: { today: '2026-12-07' },
        query: { pen: 'north' },
    },
    DISPLAY
)

const EMAIL = { to: ['a@example.com'], cc: [], subject: 's', message: '' }

const file = (headers?: Record<string, string>) => new Response(new Uint8Array([1, 2]), { headers })

describe('fetchExport', () => {
    it('posts to the route of the package and reads the bytes and the name', async () => {
        const server = fakeReportsServer(() =>
            file({ 'Content-Disposition': 'attachment; filename="pens-2026.csv"' })
        )
        const answer = await fetchExport(server.fetch, REQUEST, 'csv')
        expect(answer).toEqual({ bytes: new Uint8Array([1, 2]), fileName: 'pens-2026.csv' })
        const [request] = server.requests
        expect(request).toMatchObject({
            path: '/api/zoo/reports/export',
            method: 'POST',
            repeatable: true,
        })
        const { source: _source, ...sent } = REQUEST
        expect(request?.body).toEqual({ ...sent, query: { pen: 'north' }, format: 'csv' })
    })

    it('uses the given name when the answer has none', async () => {
        const server = fakeReportsServer(() => file())
        await expect(fetchExport(server.fetch, REQUEST, 'pdf', 'pens.pdf')).resolves.toMatchObject({
            fileName: 'pens.pdf',
        })
        await expect(fetchExport(server.fetch, REQUEST, 'pdf')).resolves.toMatchObject({
            fileName: 'report.pdf',
        })
    })

    it.each([
        ['csv', 'This report is too large for a file. Choose a shorter period.'],
        ['pdf', 'This report is too large for a PDF. Choose a shorter period or download CSV.'],
    ] as const)('says that the %s is too large when the call used all its memory', async (format, message) => {
        const error = { code: 'out_of_memory', message: 'The server could not answer.' }
        const server = fakeReportsServer(() => refusedAnswer(500, { error }))
        await expect(fetchExport(server.fetch, REQUEST, format)).rejects.toMatchObject({
            name: 'ExportRefusal',
            message,
        })
    })

    it('throws the refusal of the server with its status', async () => {
        const message = 'The report took too long to export.'
        const server = fakeReportsServer(() => refusedAnswer(422, { error: { message } }))
        await expect(fetchExport(server.fetch, REQUEST, 'csv')).rejects.toMatchObject({
            name: 'ExportRefusal',
            status: 422,
            message,
        })
    })
})

describe('the email routes', () => {
    it('sends the request without the source', async () => {
        const server = fakeReportsServer(() => ({ sent: true, recipients: 1 }))
        await expect(sendReportEmail(server.fetch, REQUEST, 'csv', EMAIL)).resolves.toEqual({
            sent: true,
            recipients: 1,
        })
        const [request] = server.requests
        expect(request).toMatchObject({ path: '/api/core/reports/email', repeatable: false })
        const { source: _source, ...sent } = REQUEST
        expect(request?.body).toEqual({ ...sent, format: 'csv', ...EMAIL })
    })

    it('gives the form the text and the field of a refusal', async () => {
        const error = { code: 'rejected', message: 'This address is not valid.', field: 'to' }
        const server = fakeReportsServer(() => refusedAnswer(400, { error }))
        await expect(sendReportEmail(server.fetch, REQUEST, 'csv', EMAIL)).rejects.toMatchObject({
            message: error.message,
            field: 'to',
        })
    })

    it('reads whether the server can send', async () => {
        const server = fakeReportsServer(() => ({ canSend: false }))
        await expect(fetchEmailStatus(server.fetch)).resolves.toEqual({ canSend: false })
        expect(server.requests[0]).toMatchObject({ path: '/api/core/reports/email-status' })
    })
})
