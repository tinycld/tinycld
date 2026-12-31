// What a report's screen keeps in the address: a change that is cleared leaves the address, so a reload shows what the
// reader left. The run has no route yet, so `page.route` answers it.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'
import { pressToolbar } from './report-view-helpers'
import { hubRow, seedReports, uniqueName } from './reports-helpers'

const HUB = '/a/reports'
const WIDE = { width: 1440, height: 900 }
const RUN = '**/api/salesstub/reports/run**'
const NOTE = { id: 'note', type: 'text', label: 'Note' }
const SALES = { source: 'salesstub.sales', field: 'customer' }

/** Answers each run with two rows, and returns the bodies that the runs sent. */
async function answerRuns(page: Page, drillTo = '', moreColumns = 0): Promise<string[]> {
    const bodies: string[] = []
    const drill = drillTo === '' ? undefined : { reportId: drillTo, title: 'Detail' }
    // With many columns the rows of a phone wrap, and the sort is a chip in place of the headings
    const more = Array.from({ length: moreColumns }, (_, index) => ({
        id: `more${index}`,
        label: `Figure of month ${index}`,
        type: 'number',
        sortable: true,
    }))
    const moreCells = Object.fromEntries(more.map(column => [column.id, 123456]))
    const row = (name: string) => ({
        id: name,
        kind: 'detail',
        depth: 0,
        label: name,
        open: `salesstub/panel/${name}`,
        cells: { name, amount: 100, 'amount@drill': {}, ...moreCells },
    })
    await page.route(RUN, route => {
        bodies.push(route.request().postData() ?? '')
        return route.fulfill({
            json: {
                columns: [
                    { id: 'name', label: 'Customer', type: 'text', sortable: true },
                    { id: 'amount', label: 'Amount', type: 'number', sortable: true, drill },
                    ...more,
                ],
                rows: [row('Ada'), row('Bo')],
                notices: [],
                topics: [],
                page: null,
                params: [],
                headerLines: [],
            },
        })
    })
    return bodies
}

const hasUndefined = (page: Page) => page.url().includes('undefined')

/** Reloads, and waits for the report: its address and its runs then say what the reload read. */
async function reload(page: Page, bodies: string[]) {
    bodies.length = 0
    await page.reload()
    await expect(page.getByTestId('report-table')).toBeVisible()
    expect(hasUndefined(page)).toBe(false)
    expect(bodies.join()).not.toContain('undefined')
}

// the address is the subject: what the reader sets goes into it, and what they clear leaves it
test('an option and a sort that are cleared leave the address', async ({ page, server }) => {
    const [id = ''] = await seedReports(server, [
        { title: uniqueName('Address'), ...SALES, params: [NOTE] },
    ])
    const bodies = await answerRuns(page)
    await login(page, { startAt: `${HUB}/${id}` })
    await expect(page.getByTestId('report-table')).toBeVisible()
    const note = await page.getByTestId('report-controls').innerText()

    await pressToolbar(page, 'report-customize-open', 'Customize')
    await page.getByTestId('report-option-without-cents').click()
    await expect(page).toHaveURL(/nocents=1/)
    expect(hasUndefined(page)).toBe(false)
    await page.getByTestId('report-option-without-cents').click()
    await expect(page).not.toHaveURL(/nocents/)
    expect(hasUndefined(page)).toBe(false)
    await page.getByTestId('report-customize-close').click()

    const sort = page.getByTestId('report-sort-name')
    await sort.click()
    await expect(page).toHaveURL(/[?&]s=/)
    const ascending = page.url()
    await sort.click()
    await expect(page).not.toHaveURL(ascending)
    await sort.click()
    await expect(page).not.toHaveURL(/[?&]s=/)

    await reload(page, bodies)
    await expect(page.getByTestId('report-controls')).toHaveText(note, { useInnerText: true })
})

test('a drill panel and a record panel that are closed stay closed', async ({ page, server }) => {
    const [target = ''] = await seedReports(server, [
        { title: 'Detail', ...SALES },
        { title: 'Summary', ...SALES },
    ])
    const bodies = await answerRuns(page, target)
    await page.setViewportSize(WIDE)
    await login(page, { startAt: HUB })
    await hubRow(page, 'Summary').click()
    await expect(page.getByTestId('report-title')).toHaveText('Summary')

    await page.getByTestId('report-cell-amount-Ada').click()
    await expect(page.getByTestId('report-drill-panel')).toBeVisible()
    await page.getByTestId('report-drill-close').click()
    await expect(page.getByTestId('report-drill-panel')).toHaveCount(0)
    await reload(page, bodies)
    await expect(page.getByTestId('report-drill-panel')).toHaveCount(0)

    // The panel of the fixture package, which it gives through the slot `core.reportPanels`
    await page.getByRole('link', { name: 'Open: Ada' }).click()
    await expect(page.getByTestId('report-record-panel')).toBeVisible()
    await expect(page.getByTestId('report-record-panel-title')).toHaveText('Stub record Ada')
    await expect(page.getByTestId('stub-record-panel-body')).toHaveText('Ada')
    await page.getByTestId('report-record-panel-close').click()
    await expect(page.getByTestId('report-record-panel')).toHaveCount(0)
    await reload(page, bodies)
    await expect(page.getByTestId('report-record-panel')).toHaveCount(0)

    // A panel adds no entry to the history: Back leaves the report
    await page.goBack()
    await expect(hubRow(page, 'Summary')).toBeVisible()
})

// the address is the subject: the sort of a phone goes into it, and leaves it
test('on a phone a sort that is cleared leaves the address', async ({ page, server }) => {
    const [id = ''] = await seedReports(server, [{ title: uniqueName('Phone address'), ...SALES }])
    const bodies = await answerRuns(page, '', 5)
    await page.setViewportSize(PHONE)
    await login(page, { startAt: `${HUB}/${id}` })

    await page.getByTestId('report-sort-menu').click()
    await page.getByTestId('report-sort-choice-name-desc').click()
    await expect(page).toHaveURL(/[?&]s=/)
    await page.getByTestId('report-sort-menu').click()
    await page.getByTestId('report-sort-choice-none').click()
    await expect(page).not.toHaveURL(/[?&]s=/)
    expect(hasUndefined(page)).toBe(false)
    await reload(page, bodies)
})

// the address is the subject: the tab of the hub leaves it
test('the tab and the package filter of the hub leave the address', async ({ page }) => {
    await login(page, { startAt: `${HUB}?tab=shared` })
    await page.getByTestId('reports-hub-tab-mine').click()
    await expect(page).not.toHaveURL(/tab=/)
    expect(hasUndefined(page)).toBe(false)

    // To another tab and back in one screen
    await page.getByTestId('reports-hub-tab-published').click()
    await expect(page).toHaveURL(/[?&]tab=published/)
    await page.getByTestId('reports-hub-tab-mine').click()
    await expect(page).not.toHaveURL(/tab=/)
    expect(page.url()).not.toContain('undefined')

    // full load: the filter of a package is only in the address, and core has no link with it
    await page.goto(`${HUB}?package=widgets`)
    await page.getByTestId('reports-hub-show-all').click()
    await expect(page.getByTestId('reports-hub-filter')).toHaveCount(0)
    expect(hasUndefined(page)).toBe(false)
})
