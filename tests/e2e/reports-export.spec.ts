import fs from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { openSettingsItem, TEST_USER_EMAIL } from './helpers'
import {
    cellOf,
    downloadReport,
    openExportMenu,
    pressToolbar,
    rowOf,
    waitForTableFit,
} from './report-view-helpers'
import {
    CALENDAR_YEAR_TITLE,
    holdRuns,
    loginAsShippedOwner,
    openDrilled,
    openTeamBalance,
    STUB_FLOOR_LINE,
    seedStub,
    setPeriod,
    TEAM_BALANCE_TITLE,
    uniqueName,
    xlsxRows,
} from './reports-helpers'

/**
 * Report exports (download): the Export button of a saved report's toolbar, its
 * menu's downloads, "Preparing…", refusals as a toast, the states that disable it,
 * and its rows inside "⋯" on a phone. The menu offers PDF, Excel and CSV. Each test
 * signs in as the shipped reports' owner (an admin, so Settings → Audit log opens)
 * and adds one sale with a rep (customer) no other test uses, through the stub's
 * screen.
 *
 * The report is the stub's shipped "Stub team balance" (owned by that admin): the
 * shipped "Stub larger side" has no period param, so it cannot take a period, and
 * a period with no sales is how the empty state is reached.
 *
 * `page.route` fakes only what the server cannot be made to give: a held export,
 * an export refusal (422, 500) and an invalid run (400). Files are read back in the
 * test process from the download event.
 */

const DESKTOP = { width: 1600, height: 900 }
const PHONE = { width: 390, height: 844 }
// Days no other report spec uses, so the period holds this spec's sales alone.
const FROM = '2039-05-01'
const TO = '2039-05-31'
const SALE_DAY = '2039-05-14'
const EMPTY_FROM = '1902-01-01'
const EMPTY_TO = '1902-01-31'
/** 1 234.50 in cents: its raw CSV text is `1234.50`. */
const SALE_AMOUNT = 123450
const FILE_STEM = 'stub-team-balance'
const ROW_LIMIT = 'This report is too large to export. Choose a shorter period.'
const TOAST_TITLE = 'Could not create the file'
const EXPORT_ROUTE = '**/api/salesstub/reports/export'
const RUN_ROUTE = '**/api/salesstub/reports/run'

/** Signs in, adds a team and one sale in the period, and returns the sale's rep. */
async function seedSale(page: Page, prefix: string): Promise<string> {
    await loginAsShippedOwner(page)
    const team = uniqueName(`${prefix} team`)
    const customer = uniqueName(`${prefix} rep`)
    await seedStub(page, {
        teams: [{ name: team }],
        sales: [{ team, customer, amount: SALE_AMOUNT, cost: 100, day: SALE_DAY }],
    })
    return customer
}

/** Opens the report on the period that holds the sale, and waits for the sale's row. */
async function openOnPeriod(page: Page, customer: string) {
    await page.setViewportSize(DESKTOP)
    await openTeamBalance(page)
    await setPeriod(page, FROM, TO)
    await expect(rowOf(page, customer)).toBeVisible()
}

/** Holds every export request until the returned release is called. */
async function holdExports(page: Page): Promise<() => void> {
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route(EXPORT_ROUTE, async route => {
        await held
        await route.continue()
    })
    return release
}

async function fileBytes(download: Download): Promise<Buffer> {
    return fs.readFileSync(await download.path())
}

const hasByteOrderMark = (bytes: Buffer) =>
    bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))

/**
 * The titles in the `report.export` audit rows of a CSV file of the report, read as the
 * admin (a read only). The format is in the row's metadata, which the Audit log
 * screen does not show.
 */
async function csvExportTitles(server: TestServer, reportId: string) {
    const admin = await server.signInAs(TEST_USER_EMAIL)
    const response = await admin.fetch('/api/ferrobase/v1/records/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            collection: 'core/audit_logs',
            where: {
                verb: { _eq: 'report.export' },
                resource_id: { _eq: reportId },
            },
            limit: 1000,
        }),
    })
    expect(response.ok).toBe(true)
    type Entry = { resource_label: string | null; metadata?: { format?: string } }
    const found: { records: Entry[] } = await response.json()
    return found.records
        .filter(row => row.metadata?.format === 'csv')
        .map(row => row.resource_label)
}

function isExportPost(url: string, method: string): boolean {
    return method === 'POST' && url.includes('/reports/export')
}

test.describe('report-exports: download', () => {
    test('Download CSV saves the view as it is, and writes an audit row', async ({
        page,
        server,
    }) => {
        const customer = await seedSale(page, 'Export csv')
        await openOnPeriod(page, customer)

        // The reader's sort and a hidden column are part of the view the file holds.
        await page.getByTestId('report-sort-amount').click()
        await expect.poll(() => new URL(page.url()).searchParams.get('s')).toBe('amount:asc')
        await pressToolbar(page, 'report-customize-open', 'Customize')
        await page.getByTestId('report-customize-section-columns').click()
        await page.getByTestId('report-option-column-cost').click()
        await expect(page.getByTestId('report-heading-cost')).toHaveCount(0)
        await page.getByTestId('report-customize-close').click()
        await expect(page.getByTestId('report-customize')).toHaveCount(0)

        // Export is the toolbar's button right after Copy link.
        const exportButton = page.getByTestId('report-export-open')
        await expect(exportButton).toBeVisible()
        await expect
            .poll(async () => {
                const copy = await page.getByTestId('report-copy-link').boundingBox()
                const exp = await exportButton.boundingBox()
                return copy && exp ? exp.x > copy.x : null
            })
            .toBe(true)
        expect(
            await exportButton.evaluate(
                element =>
                    element
                        .closest('[data-testid^="toolbar-item-"]')
                        ?.previousElementSibling?.getAttribute('data-testid') ?? null
            )
        ).toBe('toolbar-item-copy-link')

        const reportId = new URL(page.url()).pathname.split('/').pop() ?? ''
        const titlesBefore = await csvExportTitles(server, reportId)
        const sent = page.waitForRequest(r => isExportPost(r.url(), r.method()))
        const download = await downloadReport(page, 'csv')
        const body = (await sent).postDataJSON()
        expect(body.format).toBe('csv')
        expect(body.reportId).toBe(reportId)
        expect(body.options.sort).toEqual([{ col: 'amount', dir: 'asc' }])
        expect(body.options.display.hidden).toContain('cost')
        expect(body.options.zone.name).not.toBe('')
        expect(body.zoneWords).toMatch(/\S/)
        expect(typeof body.hour12).toBe('boolean')

        expect(download.suggestedFilename()).toBe(`${FILE_STEM}-${FROM}-to-${TO}.csv`)
        const bytes = await fileBytes(download)
        expect(hasByteOrderMark(bytes)).toBe(true)
        const lines = bytes.subarray(3).toString('utf8').split('\r\n')
        const headings = (lines[0] ?? '').split(',')
        expect(headings[0]).toBe('Customer')
        expect(headings).toContain('Amount')
        expect(headings).not.toContain('Cost')
        const saleLine = lines.find(line => line.startsWith(`${customer},`))
        expect(saleLine, `a line for ${customer}`).toBeDefined()
        expect(saleLine?.split(',')).toContain('1234.50')
        await expect(exportButton).toHaveText('Export')

        // This download wrote one audit row of its own: a CSV export of this report.
        // The file's tests run one after another in one worker, and no other spec
        // exports this report, so nothing else adds such a row meanwhile.
        // It has no title: this report is a draft, and each manager reads the log.
        await expect.poll(() => csvExportTitles(server, reportId)).toEqual([...titlesBefore, null])
        await openSettingsItem(page, 'Audit log')
        const exportMark = page.getByText('Report export', { exact: true })
        const exportRows = page.getByTestId('audit-row').filter({ has: exportMark })
        await expect(exportRows.first()).toBeVisible()
        await expect(exportRows.filter({ hasText: TEAM_BALANCE_TITLE })).toHaveCount(0)
    })

    test('while the file is prepared the button says so, and the report does not run again', async ({
        page,
    }) => {
        const customer = await seedSale(page, 'Export held')
        await openOnPeriod(page, customer)
        const amountBefore = await (await cellOf(page, 'amount', customer)).textContent()
        const exportButton = page.getByTestId('report-export-open')
        await expect(exportButton).toBeVisible()

        const release = await holdExports(page)
        let runs = 0
        page.on('request', request => {
            if (request.method() === 'POST' && request.url().includes('/reports/run')) runs++
        })
        const downloaded = page.waitForEvent('download')
        await openExportMenu(page)
        await page.getByTestId('report-export-csv').click()

        await expect(exportButton).toBeDisabled()
        await expect(exportButton).toHaveText('Preparing…')
        await expect(page.getByTestId('report-preparing')).toHaveText('Preparing…')
        await expect(rowOf(page, customer)).toBeVisible()
        await expect(await cellOf(page, 'amount', customer)).toHaveText(amountBefore ?? '')

        release()
        const download = await downloaded
        await page.unrouteAll({ behavior: 'wait' })
        expect(runs).toBe(0)
        await expect(exportButton).toHaveText('Export')
        await expect(exportButton).toBeEnabled()
        await expect(page.getByTestId('report-preparing')).toHaveCount(0)
        expect(hasByteOrderMark(await fileBytes(download))).toBe(true)
    })

    test('a refused export shows a toast and leaves the report as it was', async ({ page }) => {
        const customer = await seedSale(page, 'Export refused')
        await openOnPeriod(page, customer)
        const amountBefore = await (await cellOf(page, 'amount', customer)).textContent()
        let downloads = 0
        page.on('download', () => {
            downloads++
        })
        const exportButton = page.getByTestId('report-export-open')
        await expect(exportButton).toBeVisible()

        await page.route(EXPORT_ROUTE, route =>
            route.fulfill({
                status: 422,
                json: { error: { code: 'too_many_rows', message: ROW_LIMIT } },
            })
        )
        await openExportMenu(page)
        await page.getByTestId('report-export-csv').click()
        const limitToast = page.getByTestId('toast-card').filter({ hasText: ROW_LIMIT })
        await expect(limitToast).toContainText(TOAST_TITLE)
        await expect(limitToast.getByTestId('toast-variant-error')).toBeVisible()
        await expect(rowOf(page, customer)).toBeVisible()
        await expect(await cellOf(page, 'amount', customer)).toHaveText(amountBefore ?? '')
        await expect(exportButton).toBeEnabled()
        await expect(exportButton).toHaveText('Export')
        await page.unrouteAll({ behavior: 'wait' })

        // A failure with no message of its own names the status.
        await page.route(EXPORT_ROUTE, route =>
            route.fulfill({ status: 500, contentType: 'text/plain', body: '' })
        )
        await openExportMenu(page)
        await page.getByTestId('report-export-csv').click()
        const failedToast = page
            .getByTestId('toast-card')
            .filter({ hasText: 'The server answered 500.' })
        await expect(failedToast).toContainText(TOAST_TITLE)
        await expect(failedToast.getByTestId('toast-variant-error')).toBeVisible()
        await expect(exportButton).toBeEnabled()
        await page.unrouteAll({ behavior: 'wait' })
        expect(downloads).toBe(0)
    })

    test('Export works only when the report can be exported, an empty one included', async ({
        page,
        context,
    }) => {
        const customer = await seedSale(page, 'Export states')
        await page.setViewportSize(DESKTOP)
        const exportButton = page.getByTestId('report-export-open')

        // An invalid report (the run refused with 400).
        await page.route(RUN_ROUTE, route =>
            route.fulfill({
                status: 400,
                json: {
                    error: { code: 'invalid_request', message: 'The report is not valid.' },
                },
            })
        )
        await openTeamBalance(page)
        await expect(page.getByTestId('report-invalid')).toBeVisible()
        await expect(exportButton).toBeDisabled()
        await page.unrouteAll({ behavior: 'wait' })
        await setPeriod(page, FROM, TO)
        await expect(rowOf(page, customer)).toBeVisible()
        await expect(exportButton).toBeEnabled()

        // Offline (connection-indicator.spec.ts waits for the same notice).
        const offlineNotice = page.getByText('Offline — waiting for a connection', { exact: true })
        await context.setOffline(true)
        await expect(offlineNotice).toBeVisible({ timeout: 3_000 })
        await expect(exportButton).toBeDisabled()
        await context.setOffline(false)
        await expect(offlineNotice).toBeHidden({ timeout: 2_000 })
        await expect(exportButton).toBeEnabled()

        // While a changed run loads, the view still shows the last result, whose
        // period would name the file: Export waits. The empty period is a
        // body this test has not run, so the run is not served from the cache.
        const releaseRun = await holdRuns(page)
        await setPeriod(page, EMPTY_FROM, EMPTY_TO)
        await expect(page.getByTestId('report-updating')).toBeVisible()
        await expect(rowOf(page, customer)).toBeVisible()
        await expect(exportButton).toBeDisabled()
        releaseRun()
        await page.unrouteAll({ behavior: 'wait' })

        // An empty report exports its headings.
        await expect(page.getByTestId('report-empty')).toBeVisible()
        await expect(exportButton).toBeEnabled()
        // The pages of a PDF are in packages/core/server/internal/reports/export/size.test.ts
        for (const [format, start] of [
            ['xlsx', 'PK'],
            ['pdf', '%PDF'],
        ] as const) {
            const download = await downloadReport(page, format)
            expect(download.suggestedFilename()).toBe(
                `${FILE_STEM}-${EMPTY_FROM}-to-${EMPTY_TO}.${format}`
            )
            const bytes = await fileBytes(download)
            expect(bytes.subarray(0, start.length).toString('latin1')).toBe(start)
            await expect(exportButton).toBeEnabled()
        }
    })

    test('on a phone the export rows are entries of "⋯"', async ({ page }) => {
        const customer = await seedSale(page, 'Export phone')
        await openOnPeriod(page, customer)
        await expect(page.getByTestId('report-export-open')).toBeVisible()

        await page.setViewportSize(PHONE)
        await waitForTableFit(page)
        const more = page.getByTestId('toolbar-more-button')
        await expect(more).toBeVisible()
        await expect(page.getByTestId('report-export-open')).toHaveCount(0)

        await more.click()
        for (const [testId, label] of [
            ['report-export-pdf', 'Download PDF'],
            ['report-export-xlsx', 'Download Excel'],
            ['report-export-csv', 'Download CSV'],
        ] as const) {
            const row = page.getByTestId(testId)
            await expect(row).toHaveAttribute('role', 'menuitem')
            await expect(row).toContainText(label)
        }
        await expect(page.getByRole('menuitem', { name: 'Export', exact: true })).toHaveCount(0)
        const downloaded = page.waitForEvent('download')
        await page.getByTestId('report-export-csv').click()
        expect((await downloaded).suggestedFilename()).toMatch(/\.csv$/)

        // While a second file is prepared, the status slot says so and the rows wait.
        const release = await holdExports(page)
        const second = page.waitForEvent('download')
        await more.click()
        await page.getByTestId('report-export-xlsx').click()
        await expect(page.getByTestId('report-preparing')).toHaveText('Preparing…')
        await more.click()
        for (const testId of ['report-export-pdf', 'report-export-xlsx', 'report-export-csv']) {
            await expect(page.getByTestId(testId)).toBeDisabled()
        }
        await page.keyboard.press('Escape')
        release()
        await second
        await page.unrouteAll({ behavior: 'wait' })
        await expect(page.getByTestId('report-preparing')).toHaveCount(0)
    })
})

// The shipped "Stub calendar year" prints its spec header line, the stub's one
// floor row, which the run looks up (E2).
test.describe('reports: header lines in the export', () => {
    test('the Excel export prints the header line under the period', async ({ page }) => {
        await loginAsShippedOwner(page)
        const team = uniqueName('Header team')
        const customer = uniqueName('Header rep')
        await seedStub(page, {
            teams: [{ name: team }],
            sales: [
                {
                    team,
                    customer,
                    amount: SALE_AMOUNT,
                    cost: 0,
                    day: `${new Date().getFullYear()}-01-02`,
                },
            ],
        })
        await page.setViewportSize(DESKTOP)
        await openDrilled(page, CALENDAR_YEAR_TITLE)
        await expect(rowOf(page, customer)).toBeVisible()
        await expect(page.getByTestId('report-header-param-header-0')).toHaveText(STUB_FLOOR_LINE)
        const period = (await page.getByTestId('report-document-period').textContent()) ?? ''
        expect(period).not.toBe('')

        const rows = xlsxRows(await fileBytes(await downloadReport(page, 'xlsx')))
        const periodRow = [...rows].find(([, cells]) => cells[0] === period)?.[0]
        expect(periodRow, `a row that reads ${period}`).toBeDefined()
        expect(rows.get((periodRow ?? 0) + 1)?.[0]).toBe(STUB_FLOOR_LINE)
    })
})
