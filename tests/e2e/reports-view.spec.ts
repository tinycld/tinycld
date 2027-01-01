import type { Locator, Page } from '@playwright/test'
import { loginAs, PHONE } from './helpers'
import { expect, sharedMemberTest } from './report-fixtures'
import { cellOf, pressToolbar, rowOf, toolbarHasMore } from './report-view-helpers'
import {
    addColumn,
    CALENDAR_YEAR_TITLE,
    chooseOption,
    EMPTY_TEXT_TITLE,
    holdRuns,
    hubRow,
    openDrilled,
    openReportsHub,
    SALES_SOURCE,
    STUB_EMPTY_TEXT,
    STUB_FLOOR_LINE,
    saveNewReport,
    seedStub,
    setPeriod,
    startReport,
    uniqueName,
} from './reports-helpers'

/**
 * The report view against the salesstub package: the period chip and filter
 * chips edit the report's params, Customize changes the number format and the
 * columns, a copied link reopens the report as it was, and an expanded group keeps
 * the figures in view while it loads. The file's shared member owns the three sales
 * that some tests read; they add none. A test with other sales, or one that signs
 * in again, has its own member.
 * Days are in the current calendar year, which is the stub source's fiscal year.
 *
 * The copied-link test opens the link with page.goto after signing in: opening a
 * pasted link is a full page load, which is the behaviour under test, not an
 * in-app move.
 */
const YEAR = new Date().getFullYear()

async function topOf(locator: Locator): Promise<number> {
    return (await locator.boundingBox())?.y ?? -1
}

type Box = { x: number; y: number; width: number; height: number } | null

function overlaps(a: Box, b: Box): boolean {
    if (!a || !b) return false
    return (
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    )
}

// "Updating…" shows in its own slot in the header: a status live region that is
// always there, so the table does not move and nothing is covered while it shows.
async function expectUpdatingInItsSlot(p: Page, tableTop: number) {
    const slot = p.getByTestId('report-updating-slot')
    await expect(slot).toHaveAttribute('role', 'status')
    await expect(slot).toHaveAttribute('aria-live', 'polite')
    await expect(slot.getByTestId('report-updating')).toHaveText('Updating…')
    expect(await topOf(p.getByTestId('report-table'))).toBe(tableTop)
    const box = await slot.boundingBox()
    for (const id of ['report-back', 'report-title']) {
        expect(overlaps(box, await p.getByTestId(id).boundingBox()), id).toBe(false)
    }
}

async function seedSales(p: Page) {
    const team = uniqueName('Team')
    await seedStub(p, {
        teams: [{ name: team }],
        sales: [
            { team, customer: 'Alpha', amount: 150000, cost: 10000, day: `${YEAR}-01-10` },
            { team, customer: 'Beta', amount: 20000, cost: 5000, day: `${YEAR}-02-10` },
            { team, customer: 'Gamma', amount: 30000, cost: 5000, day: `${YEAR}-03-10` },
        ],
    })
}

const test = sharedMemberTest(seedSales)

// A saved report over the seedSales sales, open on its view.
async function makeReport(p: Page, askDay: boolean, title = uniqueName('View')) {
    await openReportsHub(p)
    await startReport(p, SALES_SOURCE)
    await addColumn(p, ['amount'])
    await chooseOption(p, 'report-builder-column-1-aggregate', 'sum')
    await addColumn(p, ['cost'])
    if (askDay) {
        await p.getByTestId('report-builder-section-filter').click()
        await p.getByTestId('report-builder-filter-add-condition').click()
        await p
            .getByTestId('report-builder-picker')
            .getByTestId('report-builder-pick-field-day')
            .click()
        await chooseOption(p, 'report-builder-filter-0-op', 'between')
        await p.getByTestId('report-builder-filter-0-ask').click()
        await chooseOption(p, 'report-builder-filter-0-default', 'thisFiscalYear')
        await p.getByTestId('report-builder-filter-add-condition').click()
        await p
            .getByTestId('report-builder-picker')
            .getByTestId('report-builder-pick-field-customer')
            .click()
        await chooseOption(p, 'report-builder-filter-1-op', 'contains')
        await p.getByTestId('report-builder-filter-1-ask').click()
    }
    await saveNewReport(p, title)
}

// The title ends before the first action starts, on one line; only a title too
// long for its room is cut, and it ends in "…".
async function expectTitleBeforeActions(p: Page, isCut: boolean) {
    const title = p.getByTestId('report-title')
    const customize = p.getByTestId('report-customize-open')
    await expect
        .poll(async () => {
            const titleBox = await title.boundingBox()
            const customizeBox = await customize.boundingBox()
            if (!titleBox || !customizeBox) return null
            return title.evaluate(
                (element, gap) => ({
                    isClear: gap >= 0,
                    isCut: element.scrollWidth > element.clientWidth,
                    overflow: getComputedStyle(element).textOverflow,
                }),
                customizeBox.x - (titleBox.x + titleBox.width)
            )
        })
        .toEqual({ isClear: true, isCut, overflow: 'ellipsis' })
}

async function addCustomerFilter(p: Page, text: string) {
    await p.getByTestId('report-add-filter').click()
    await p.getByTestId('report-add-filter-customer').click()
    await p.getByTestId('report-filter-value').fill(text)
    await p.getByTestId('report-filter-apply').click()
    await expect(p.getByTestId('report-param-customer')).toHaveText(`Customer: “${text}”`)
}

test.describe('the report view', () => {
    test('the period chip and a filter chip edit the run, and a copied link keeps them', async ({
        freshMember,
        browser,
    }) => {
        const { page: p, user } = freshMember
        await seedSales(p)
        await makeReport(p, true)
        const table = p.getByTestId('report-table')
        await expect(p.getByTestId('report-param-day')).toHaveText('Day: This fiscal year')
        await expect(p.getByTestId('report-document-period')).toContainText(String(YEAR))
        await expect(table.getByText('Gamma', { exact: true })).toBeVisible()

        await p.getByTestId('report-param-day').click()
        await p.getByTestId('report-period-preset-custom').click()
        await p.getByTestId('report-period-from').fill(`${YEAR}-13-01`)
        await expect(p.getByTestId('report-period-error')).toHaveText('Enter a date as YYYY-MM-DD.')
        await p.getByTestId('report-period-from').fill(`${YEAR}-02-01`)
        await expect(p.getByTestId('report-period-error')).toHaveCount(0)
        await p.getByTestId('report-period-to').fill(`${YEAR}-02-28`)
        await expect.poll(() => p.url()).toContain(`p-day=${YEAR}-02-01..${YEAR}-02-28`)
        await p.keyboard.press('Escape')
        await expect(p.getByTestId('report-period-popover')).toHaveCount(0)
        await expect(table.getByText('Beta', { exact: true })).toBeVisible()
        await expect(table.getByText('Alpha', { exact: true })).toHaveCount(0)
        await expect(p.getByTestId('report-document-period')).toHaveText(
            `February 1 – February 28, ${YEAR}`
        )

        await addCustomerFilter(p, 'Gam')
        await expect(p.getByTestId('report-empty-message')).toHaveText(
            `No rows for February 1 – February 28, ${YEAR}`
        )
        await p.getByTestId('report-empty-action').click()
        await expect(p.getByTestId('report-param-customer')).toHaveCount(0)
        await expect(table.getByText('Beta', { exact: true })).toBeVisible()

        // The copied link is the report's full address with this run's options.
        await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
        await pressToolbar(p, 'report-copy-link', 'Copy link')
        await expect(p.getByText('Link copied', { exact: true })).toBeVisible()
        const link = await p.evaluate(() => navigator.clipboard.readText())
        // On web the server address is the page's own origin.
        const origin = new URL(p.url()).origin
        expect(link.slice(0, origin.length + 1)).toBe(`${origin}/`)
        expect(link).toContain(`/reports/`)
        expect(link).toContain(`p-day=${YEAR}-02-01..${YEAR}-02-28`)
        const other = await browser.newContext()
        try {
            const q = await other.newPage()
            await loginAs(q, user.email, user.password)
            // full load: a pasted link opens with a load
            await q.goto(link)
            await expect(q.getByTestId('report-param-day')).toHaveText(
                new RegExp(`^Day: Feb 1 – Feb 28, ${YEAR}$`)
            )
            await expect(
                q.getByTestId('report-table').getByText('Beta', { exact: true })
            ).toBeVisible()
        } finally {
            await other.close()
        }
    })

    test('a phone saves a copy from the menu of the report', async ({ freshMember }) => {
        const { page: p } = freshMember
        await seedSales(p)
        const title = uniqueName('Phone copy')
        await makeReport(p, false, title)
        await p.setViewportSize(PHONE)

        await pressToolbar(p, 'report-save-as', 'Save as…')
        const name = p.getByRole('textbox', { name: 'Save as', exact: true })
        await expect(name).toHaveValue(`Copy of ${title}`)
        await name.fill(`${title} two`)
        await p.getByRole('button', { name: 'Save copy', exact: true }).click()

        await expect(p.getByTestId('report-title').filter({ visible: true })).toHaveText(
            `${title} two`
        )
    })

    test('a report that does not update by itself says so, and Refresh runs it again', async ({
        freshMember,
        browser,
    }) => {
        const { page: p, user } = freshMember
        // A run is manual only over a source too large to follow, which no test can fill. So the answer of the server
        // gets the mark, and nothing else of it changes.
        await p.route('**/api/salesstub/reports/run', async route => {
            const response = await route.fetch()
            await route.fulfill({
                response,
                json: { ...(await response.json()), manual: true, topics: [] },
            })
        })
        await seedSales(p)
        await makeReport(p, false)
        await expect(p.getByTestId('report-manual-note')).toHaveText(
            'This report does not update by itself. Press Refresh to see new changes.'
        )
        const table = p.getByTestId('report-table')
        await expect(table.getByText('Beta', { exact: true })).toBeVisible()

        const other = await browser.newContext()
        try {
            const q = await other.newPage()
            await loginAs(q, user.email, user.password)
            const team = uniqueName('Late team')
            await seedStub(q, {
                teams: [{ name: team }],
                sales: [
                    {
                        team,
                        customer: 'Delta',
                        amount: 100,
                        cost: 100,
                        day: `${YEAR}-04-10`,
                    },
                ],
            })
        } finally {
            await other.close()
        }
        await expect(table.getByText('Delta', { exact: true })).toHaveCount(0)
        await p.getByTestId('report-refresh').click()
        await expect(table.getByText('Delta', { exact: true })).toBeVisible()
    })

    test('a sale added in another browser shows in the open report', async ({
        freshMember,
        browser,
    }) => {
        const { page: p, user } = freshMember
        await seedSales(p)
        await makeReport(p, false)
        const other = await browser.newContext()
        try {
            const q = await other.newPage()
            await loginAs(q, user.email, user.password)
            const team = uniqueName('Live team')
            await seedStub(q, {
                teams: [{ name: team }],
                sales: [{ team, customer: 'Live Co', amount: 999, cost: 0, day: `${YEAR}-04-01` }],
            })
            await expect(
                p.getByTestId('report-table').getByText('Live Co', { exact: true })
            ).toBeVisible()
        } finally {
            await other.close()
        }
    })

    test('a Refresh that fails keeps the figures and says so, until Retry gets them', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        let failure: number | undefined
        // The answer has the manual mark, so the report has its Refresh button
        await p.route('**/api/salesstub/reports/run', async route => {
            if (failure) {
                await route.fulfill({ status: failure, json: { message: 'no' } })
                return
            }
            const response = await route.fetch()
            await route.fulfill({
                response,
                json: { ...(await response.json()), manual: true, topics: [] },
            })
        })
        await seedSales(p)
        await makeReport(p, false)
        const line = p.getByTestId('report-refresh-failed')
        const figure = p.getByTestId('report-table').getByText('Beta', { exact: true })
        await expect(figure).toBeVisible()
        await expect(line).toHaveCount(0)

        for (const status of [500, 429]) {
            failure = status
            await p.getByTestId('report-refresh').click()
            await expect(line).toContainText(
                'Could not refresh. These figures are from the last run.'
            )
            await expect(figure).toBeVisible()
            failure = undefined
            await p.getByTestId('report-refresh-retry').click()
            await expect(line).toHaveCount(0)
            await expect(figure).toBeVisible()
        }
    })

    test('Customize changes the number format and hides a column', async ({ p }) => {
        await makeReport(p, false)
        await expect(await cellOf(p, 'amount', 'Alpha')).toHaveText('1,500.00')
        await pressToolbar(p, 'report-customize-open', 'Customize')
        await p.getByTestId('report-option-divide-by-1000').click()
        await expect(await cellOf(p, 'amount', 'Alpha')).toHaveText('1.50')
        await expect(p.getByTestId('report-thousands-note')).toBeVisible()
        await expect.poll(() => p.url()).toContain('div1000=1')
        await p.getByTestId('report-customize-section-columns').click()
        await p.getByTestId('report-option-column-cost').click()
        await expect(p.getByTestId('report-heading-cost')).toHaveCount(0)
        await expect.poll(() => p.url()).toContain('hide=cost')
        await p.getByTestId('report-customize-reset').click()
        await expect(p.getByTestId('report-heading-cost')).toBeVisible()
        await expect(p.getByTestId('report-thousands-note')).toHaveCount(0)
        await expect.poll(() => p.url()).not.toContain('div1000')
        await p.getByTestId('report-customize-close').click()
        await expect(p.getByTestId('report-customize')).toHaveCount(0)
    })

    test('Reset to defaults keeps the params the reader set', async ({ p }) => {
        await makeReport(p, true)
        await addCustomerFilter(p, 'Gam')
        await pressToolbar(p, 'report-customize-open', 'Customize')
        await p.getByTestId('report-option-without-cents').click()
        await expect.poll(() => p.url()).toContain('nocents=1')
        await p.getByTestId('report-customize-reset').click()
        await expect.poll(() => p.url()).not.toContain('nocents')
        await expect(p.getByTestId('report-param-customer')).toHaveText('Customer: “Gam”')
        // the address is the subject: the reset leaves the params of the reader in it
        await expect(p).toHaveURL(/p-customer=Gam/)
    })

    test('several choices apply on Apply, and one choice applies when pressed', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        const team = uniqueName('Team')
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                { team, customer: 'Alpha', amount: 100, cost: 0, day: `${YEAR}-01-10` },
                {
                    team,
                    customer: 'Gamma',
                    amount: 200,
                    cost: 0,
                    day: `${YEAR}-01-20`,
                    status: 'paid',
                },
            ],
        })
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        // An asked "is" (one choice, param status) and an asked "is any of"
        // (several choices, param status2).
        await p.getByTestId('report-builder-section-filter').click()
        for (const [i, op] of ['eq', 'in'].entries()) {
            await p.getByTestId('report-builder-filter-add-condition').click()
            await p
                .getByTestId('report-builder-picker')
                .getByTestId('report-builder-pick-field-status')
                .click()
            await chooseOption(p, `report-builder-filter-${i}-op`, op)
            await p.getByTestId(`report-builder-filter-${i}-ask`).click()
        }
        await saveNewReport(p, uniqueName('Choices'))
        const table = p.getByTestId('report-table')
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()

        await p.getByTestId('report-add-filter').click()
        await p.getByTestId('report-add-filter-status2').click()
        await expect(p.getByTestId('report-filter-apply')).toBeDisabled()
        await p.getByTestId('report-filter-option-open').click()
        await p.getByTestId('report-filter-option-paid').click()
        await p.getByTestId('report-filter-apply').click()
        await expect(p.getByTestId('report-param-status2')).toHaveText('Status: Open, Paid')
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()
        await expect(table.getByText('Gamma', { exact: true })).toBeVisible()

        await p.getByTestId('report-add-filter').click()
        await p.getByTestId('report-add-filter-status').click()
        await p.getByTestId('report-filter-option-paid').click()
        await expect(p.getByTestId('report-param-status')).toHaveText('Status: Paid')
        await expect(table.getByText('Alpha', { exact: true })).toHaveCount(0)
        await expect(table.getByText('Gamma', { exact: true })).toBeVisible()
    })

    test('an asked number starts empty and applies the typed value', async ({ freshMember }) => {
        const p = freshMember.page
        const team = uniqueName('Team')
        const sale = { team, amount: 100, cost: 0, day: `${YEAR}-01-10` }
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                { ...sale, customer: 'Few', quantity: 1 },
                { ...sale, customer: 'Many', quantity: 5 },
            ],
        })
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await p.getByTestId('report-builder-section-filter').click()
        await p.getByTestId('report-builder-filter-add-condition').click()
        await p
            .getByTestId('report-builder-picker')
            .getByTestId('report-builder-pick-field-quantity')
            .click()
        await chooseOption(p, 'report-builder-filter-0-op', 'gte')
        await p.getByTestId('report-builder-filter-0-ask').click()
        await saveNewReport(p, uniqueName('Quantity'))
        const table = p.getByTestId('report-table')
        await expect(table.getByText('Few', { exact: true })).toBeVisible()

        await p.getByTestId('report-add-filter').click()
        await p.getByTestId('report-add-filter-quantity').click()
        const value = p.getByTestId('report-filter-value')
        await expect(value).toHaveValue('')
        await expect(p.getByTestId('report-filter-apply')).toBeDisabled()
        await value.fill('3')
        await p.getByTestId('report-filter-apply').click()
        await expect(p.getByTestId('report-param-quantity')).toHaveText('Quantity: 3')
        await expect(table.getByText('Many', { exact: true })).toBeVisible()
        await expect(table.getByText('Few', { exact: true })).toHaveCount(0)
    })

    test('an expanded group keeps the figures while it loads, and stays open for the session', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        const team = uniqueName('Team')
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                { team, customer: 'Alpha', amount: 1000, cost: 0, day: `${YEAR}-01-10` },
                {
                    team,
                    customer: 'Gamma',
                    amount: 5000,
                    cost: 0,
                    day: `${YEAR}-01-20`,
                    status: 'paid',
                },
            ],
        })
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['status'])
        await addColumn(p, ['amount'])
        await chooseOption(p, 'report-builder-column-2-aggregate', 'sum')
        await p.getByTestId('report-builder-section-group').click()
        await p.getByTestId('report-builder-group-add').click()
        await chooseOption(p, 'report-builder-group-0-col', 'status')
        const title = uniqueName('Fold')
        await saveNewReport(p, title)
        const table = p.getByTestId('report-table')
        await expect(await cellOf(p, 'amount', 'Open')).toHaveText('10.00')

        // The expanded run is held, so the figures in view while it loads can be read.
        let tableTop = await topOf(table)
        let release = await holdRuns(p)
        await rowOf(p, 'Open').click()
        await expectUpdatingInItsSlot(p, tableTop)
        await expect(await cellOf(p, 'amount', 'Open')).toHaveText('10.00')
        await expect(table.getByText('Alpha', { exact: true })).toHaveCount(0)
        release()
        await p.unrouteAll({ behavior: 'wait' })
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()
        await expect(p.getByTestId('report-updating')).toHaveCount(0)
        expect(await topOf(table)).toBe(tableTop)

        // The same on a phone, where the header row is narrow.
        await p.setViewportSize({ width: 390, height: 844 })
        await expect(rowOf(p, 'Open')).toHaveAttribute('aria-expanded', 'true')
        // D9: once the phone layout is drawn, the title is in the table's box.
        await expect
            .poll(async () => (await topOf(p.getByTestId('report-title'))) >= (await topOf(table)))
            .toBe(true)
        tableTop = await topOf(table)
        release = await holdRuns(p)
        // The open group's stuck copy lies over its row at the top, so fold from
        // the toolbar.
        await pressToolbar(p, 'report-fold-all', 'Collapse all')
        await expectUpdatingInItsSlot(p, tableTop)
        release()
        await p.unrouteAll({ behavior: 'wait' })
        await expect(table.getByText('Alpha', { exact: true })).toHaveCount(0)
        await expect(p.getByTestId('report-updating')).toHaveCount(0)

        // The builder sheet has the same slot in its header, beside Close.
        await pressToolbar(p, 'report-edit-open', 'Edit report')
        const sheet = p.getByTestId('report-builder')
        await expect(sheet).toBeVisible()
        await p.getByTestId('report-builder-section-group').click()
        release = await holdRuns(p)
        await p.getByTestId('report-builder-group-0-subtotals').click()
        const sheetSlot = sheet.getByTestId('report-updating-slot')
        await expect(sheetSlot).toHaveAttribute('role', 'status')
        // The report's own slot, under the sheet, is silent: one live region speaks.
        await expect(p.locator('[data-testid="report-updating-slot"][role="status"]')).toHaveCount(
            1
        )
        await expect(sheetSlot.getByTestId('report-updating')).toHaveText('Updating…')
        const closeBox = await p.getByTestId('report-builder-close').boundingBox()
        expect(overlaps(await sheetSlot.boundingBox(), closeBox)).toBe(false)
        release()
        await p.unrouteAll({ behavior: 'wait' })
        await expect(sheetSlot.getByTestId('report-updating')).toHaveCount(0)

        // A report being edited offers no Export. A phone folds Export out of the
        // row, so check at a desktop width, where the builder sits beside the report
        // and the row has room: no Export button, and no export rows under "⋯".
        await p.setViewportSize({ width: 1280, height: 720 })
        await expect(sheet).toHaveAttribute('role', 'complementary')
        await expect(p.getByTestId('report-fold-all')).toBeVisible()
        await expect(p.getByTestId('report-export-open')).toHaveCount(0)
        if (await toolbarHasMore(p)) {
            await p.getByTestId('toolbar-more-button').click()
            await expect(p.getByRole('menuitem').first()).toBeVisible()
            await expect(p.getByTestId('report-export-pdf')).toHaveCount(0)
            await expect(p.getByTestId('report-export-xlsx')).toHaveCount(0)
            await expect(p.getByTestId('report-export-csv')).toHaveCount(0)
            await p.keyboard.press('Escape')
        }
        await p.getByTestId('report-builder-close').click()
        await p.getByText('Discard', { exact: true }).click()
        await expect(sheet).toBeHidden()
        await p.setViewportSize({ width: 1280, height: 720 })
        await rowOf(p, 'Open').click()
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()

        await p.getByTestId('report-back').click()
        await hubRow(p, title).click()
        await expect(p.getByTestId('report-title')).toHaveText(title)
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()
        await expect(p.getByTestId('report-fold-all')).toHaveText('Collapse all')
    })

    test('a pivot over its column cap says how many values were left out', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        const team = uniqueName('Team')
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                { team, customer: 'One', amount: 100, cost: 0, day: `${YEAR}-01-10` },
                { team, customer: 'Two', amount: 100, cost: 0, day: `${YEAR}-02-10` },
            ],
        })
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['status'])
        await addColumn(p, ['amount'])
        await chooseOption(p, 'report-builder-column-2-aggregate', 'sum')
        await p.getByTestId('report-builder-section-group').click()
        await p.getByTestId('report-builder-group-add').click()
        await chooseOption(p, 'report-builder-group-0-col', 'status')
        // The notices' live region is there, empty, before any notice, so the
        // notice that appears in it is announced.
        const region = p.getByTestId('report-notices-region')
        await expect(region).toHaveAttribute('role', 'status')
        await expect(region).toHaveAttribute('aria-live', 'polite')
        await expect(region).toHaveText('')
        await p.getByTestId('report-builder-section-pivot').click()
        await p.getByTestId('report-builder-pivot-on').click()
        await p.getByTestId('report-builder-pivot-field').click()
        await p
            .getByTestId('report-builder-picker')
            .getByTestId('report-builder-pick-field-day')
            .click()
        await chooseOption(p, 'report-builder-pivot-bucket', 'month')
        await chooseOption(p, 'report-builder-pivot-cell', 'amount')
        await p.getByTestId('report-builder-pivot-max').fill('1')
        await expect(region.getByTestId('report-notice-pivotCap')).toHaveText(
            'The pivot shows its first 1 columns; 1 more are left out.'
        )
    })

    test('on a phone the chips open sheets and Customize is a sheet', async ({ p }) => {
        // A short title, which the phone header shows whole. No test finds a report
        // by its title in the hub, so it need not be unique.
        await makeReport(p, true, 'Sales')
        await p.setViewportSize({ width: 390, height: 844 })
        await expectTitleBeforeActions(p, false)
        const table = p.getByTestId('report-table')
        await addCustomerFilter(p, 'Gam')
        await expect(table.getByText('Gamma', { exact: true })).toBeVisible()
        await expect(table.getByText('Alpha', { exact: true })).toHaveCount(0)
        await p.getByTestId('report-filter-remove-customer').click()
        await expect(p.getByTestId('report-param-customer')).toHaveCount(0)
        await expect(table.getByText('Alpha', { exact: true })).toBeVisible()

        await p.getByTestId('report-param-day').click()
        await expect(p.getByText('Day', { exact: true }).last()).toBeVisible()
        await p.getByTestId('report-period-preset-lastFiscalYear').click()
        await expect(p.getByTestId('report-param-day')).toHaveText('Day: Last fiscal year')
        await expect(p.getByTestId('report-document-period')).toContainText(String(YEAR - 1))
        await expect(p.getByTestId('report-empty')).toBeVisible()
        await pressToolbar(p, 'report-customize-open', 'Customize')
        await expect(p.getByTestId('report-customize')).toBeVisible()
        await p.getByTestId('report-option-without-cents').click()
        await p.getByTestId('report-customize-close').click()
        await expect(p.getByTestId('report-customize')).toBeHidden()
        await expect.poll(() => p.url()).toContain('nocents=1')
    })

    // D11: a long chip row scrolls sideways under a fade at its right edge; the fade
    // goes once the row is scrolled to its end, and a desktop whose chips fit has none.
    test('on a phone the chips scroll sideways under a fade, and the period chip names its preset only', async ({
        p,
    }) => {
        await makeReport(p, true, 'Sales')
        await expect(p.getByTestId('report-param-day')).toHaveText('Day: This fiscal year')
        await expect(p.getByTestId('report-controls-fade')).toHaveCount(0)
        await p.setViewportSize({ width: 390, height: 844 })
        await addCustomerFilter(p, 'Gamma and every other customer of the year')
        const fade = p.getByTestId('report-controls-fade')
        await expect(fade).toBeVisible()
        await p.getByTestId('report-controls').evaluate(el => {
            el.scrollLeft = el.scrollWidth
        })
        await expect(fade).toHaveCount(0)
    })

    test('a long title ends in "…" before the actions, on a desktop and a phone', async ({ p }) => {
        const title = `${uniqueName('Long')} sales by customer, team and month for every region this year`
        await makeReport(p, false, title)
        await expectTitleBeforeActions(p, true)
        await p.setViewportSize({ width: 390, height: 844 })
        await expectTitleBeforeActions(p, true)
    })
})

// The answer to the run whose period (as JSON, '' when the run sends none, which
// is the default) passes `isPeriod`: the run of that change of the period.
function nextRun(p: Page, isPeriod: (period: string) => boolean) {
    return p.waitForResponse(response => {
        const request = response.request()
        if (request.method() !== 'POST' || !response.url().includes('/api/salesstub/reports/run')) {
            return false
        }
        const period = request.postDataJSON()?.params?.period
        return isPeriod(period === undefined ? '' : JSON.stringify(period))
    })
}

// The shipped "Stub calendar year" (`salesstub.calendar_year`):
// its period opens on This calendar year (E1), and its spec header line prints
// the stub's one floor row, which the run looks up (E2).
test.describe('reports: calendar year and header lines', () => {
    test('a calendar-year report opens on This calendar year, and the picker offers both calendar presets', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        const team = uniqueName('Team')
        const thisYear = uniqueName('This year')
        const lastYear = uniqueName('Last year')
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                { team, customer: thisYear, amount: 4000, cost: 0, day: `${YEAR}-06-15` },
                { team, customer: lastYear, amount: 3000, cost: 0, day: `${YEAR - 1}-06-15` },
            ],
        })
        await openDrilled(p, CALENDAR_YEAR_TITLE)
        const chip = p.getByTestId('report-param-period')
        await expect(chip).toHaveText('Period: This calendar year')
        await expect(rowOf(p, thisYear)).toBeVisible()
        await expect(rowOf(p, lastYear)).toHaveCount(0)

        await chip.click()
        await expect(p.getByTestId('report-period-preset-thisCalendarYear')).toHaveText(
            'This calendar year'
        )
        const lastPreset = p.getByTestId('report-period-preset-lastCalendarYear')
        await expect(lastPreset).toHaveText('Last calendar year')
        const ran = nextRun(p, period => period.includes('lastCalendarYear'))
        await lastPreset.click()
        await ran
        await p.keyboard.press('Escape')
        await expect(p.getByTestId('report-period-popover')).toHaveCount(0)
        await expect(chip).toHaveText('Period: Last calendar year')
        await expect(p.getByTestId('report-document-period')).toHaveText(
            `January 1 – December 31, ${YEAR - 1}`
        )
        await expect(rowOf(p, lastYear)).toBeVisible()
        await expect(rowOf(p, thisYear)).toHaveCount(0)
    })

    // The header reads no row of the reader's, and the empty state's action runs
    // the shared member's own sales of this year (seedSales), so it serves.
    test('a header line prints a value the run reads, and an empty calendar-year report offers This calendar year', async ({
        p,
    }) => {
        await openDrilled(p, CALENDAR_YEAR_TITLE)
        const basis = p.getByTestId('report-header-param-basis')
        const floor = p.getByTestId('report-header-param-header-0')
        await expect(basis).toHaveText('Accrual basis')
        await expect(floor).toHaveText(STUB_FLOOR_LINE)
        await expect
            .poll(async () => {
                const [b, f] = await Promise.all([basis.boundingBox(), floor.boundingBox()])
                return b && f ? f.y >= b.y + b.height - 1 : null
            })
            .toBe(true)

        const emptyRun = nextRun(p, period => period.includes('1903-01-31'))
        await setPeriod(p, '1903-01-01', '1903-01-31')
        await emptyRun
        // A report without its own empty text keeps the engine's.
        await expect(p.getByTestId('report-empty-message')).toHaveText(
            'No rows for January 1 – January 31, 1903'
        )
        const action = p.getByTestId('report-empty-action')
        await expect(action).toHaveText('Show this calendar year')
        const ran = nextRun(p, period => !period.includes('1903'))
        await action.click()
        await ran
        await expect(p.getByTestId('report-param-period')).toHaveText('Period: This calendar year')
        await expect(rowOf(p, 'Alpha')).toBeVisible()
        await expect(floor).toHaveText(STUB_FLOOR_LINE)
    })
})

// The shipped "Stub empty text" (`salesstub.empty_text`): no sale
// matches its filter, so its run always has no row.
test.describe('reports: own empty text', () => {
    test('a report with its own empty text shows it in place of "No rows" when no row matches', async ({
        p,
    }) => {
        const ran = nextRun(p, () => true)
        await openDrilled(p, EMPTY_TEXT_TITLE)
        await ran
        await expect(p.getByTestId('report-param-period')).toHaveText('Period: This calendar year')
        await expect(p.getByTestId('report-empty-message')).toHaveText(STUB_EMPTY_TEXT)
    })
})
