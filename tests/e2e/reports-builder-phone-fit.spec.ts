import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { PHONE } from './helpers'
import { pressToolbar } from './report-view-helpers'
import {
    addColumn,
    chooseOption,
    loginAsShippedOwner,
    openReportsHub,
    openTeamBalance,
    SALES_SOURCE,
    startReport,
} from './reports-helpers'
import { smallButtons } from './small-targets'

/**
 * On a phone the report builder is a full-height sheet over the report. Its title
 * row and Close must fit in the space the sheet is given, on a tall and on a short
 * phone, so the user can see what is open and close it. The shipped "Stub team
 * balance" report is only opened and closed, never changed.
 */

const DESKTOP = { width: 1600, height: 900 }
const PHONES = [
    { name: '390 x 844', size: { width: 390, height: 844 } },
    { name: '375 x 667', size: { width: 375, height: 667 } },
]

type Size = { width: number; height: number }

async function fitsViewport(locator: Locator, size: Size) {
    const box = await locator.boundingBox()
    if (!box) return false
    return (
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= size.width &&
        box.y + box.height <= size.height
    )
}

// The sheet's box is the space its host gives it (above the phone's tab bar); a
// part drawn past it is cut off or under the tab bar.
async function fitsSheet(locator: Locator, sheet: Locator) {
    const box = await locator.boundingBox()
    const host = await sheet.boundingBox()
    if (!box || !host) return false
    return box.y >= host.y && box.y + box.height <= host.y + host.height
}

async function openPhoneReport(page: Page, size: Size) {
    await loginAsShippedOwner(page)
    await page.setViewportSize(DESKTOP)
    await openTeamBalance(page)
    await page.setViewportSize(size)
    await expect(page.getByTestId('toolbar-more-button')).toBeVisible()
}

const BUILDER = '[data-testid="report-builder"]'
// The views of the arrangement are tabs, not buttons
const CONTROLS = 'button:visible, [role="button"]:visible, [role="tab"]:visible'
const INPUTS = 'input:visible:not([type="checkbox"])'

async function pickIn(page: Page, trigger: string, key: string) {
    await page.getByTestId(trigger).click()
    await page.getByTestId('report-builder-picker').getByTestId(key).click()
}

test.describe('reports: the builder on a phone has targets for a finger', () => {
    test.use({ hasTouch: true, isMobile: true })

    test('with a condition, a sort, a group and a formula', async ({ page }) => {
        await loginAsShippedOwner(page)
        await openReportsHub(page)
        await page.setViewportSize(PHONE)
        await startReport(page, SALES_SOURCE)

        await addColumn(page, ['amount'])
        await page.getByTestId('report-builder-add-formula').click()
        // A list value and a text value, each with an input of its own
        const formula = 'report-builder-column-2-formula'
        await chooseOption(page, `${formula}-root-part`, 'if')
        await chooseOption(page, `${formula}-0-part`, 'in')
        await chooseOption(page, `${formula}-0-0-part`, 'path')
        await pickIn(page, `${formula}-0-0-path`, 'report-builder-pick-field-customer')
        await chooseOption(page, `${formula}-1-part`, 'text')
        await expect(page.getByTestId(`${formula}-0-1-list`)).toBeVisible()
        await expect(page.getByTestId(`${formula}-1-text`)).toBeVisible()
        await page.getByTestId('report-builder-section-filter').click()
        await pickIn(
            page,
            'report-builder-filter-add-condition',
            'report-builder-pick-field-customer'
        )
        await page.getByTestId('report-builder-filter-add-group').click()
        await page.getByTestId('report-builder-section-group').click()
        await page.getByTestId('report-builder-group-add').click()
        await page.getByTestId('report-builder-group-0-opening').click()
        await page.getByTestId('report-builder-sort-add-menu').click()
        await page.getByRole('menuitem').first().click()
        await expect(page.getByTestId('report-builder-sort-0')).toBeVisible()

        expect(await smallButtons(page, BUILDER, CONTROLS)).toEqual([])
        expect(await smallButtons(page, BUILDER, INPUTS)).toEqual([])
    })

    test('in the share dialog', async ({ page }) => {
        await loginAsShippedOwner(page)
        await openTeamBalance(page)
        await page.setViewportSize(PHONE)
        await pressToolbar(page, 'report-share-open', 'Share')
        const dialog = '[data-testid="report-share-dialog"]'
        expect(await smallButtons(page, dialog, INPUTS)).toEqual([])
    })

    test('with a layout and its arrangement', async ({ page }) => {
        await loginAsShippedOwner(page)
        await openReportsHub(page)
        await page.setViewportSize(PHONE)
        await startReport(page, SALES_SOURCE)
        // A computed row can have its own formula in a column of amounts
        await addColumn(page, ['amount'])

        await page.getByTestId('report-builder-section-layout').click()
        await page.getByTestId('report-builder-layout-add-section').click()
        await page.getByTestId('report-builder-layout-add-row').click()
        await expect(page.getByTestId('report-builder-layout-1-cell-amount-add')).toBeVisible()
        expect(await smallButtons(page, BUILDER, CONTROLS)).toEqual([])
        // With a column formula, the row can drop its formula for the other columns
        await page.getByTestId('report-builder-layout-1-cell-amount-add').click()
        expect(await smallButtons(page, BUILDER, CONTROLS)).toEqual([])
        await page.getByTestId('report-builder-layout-1-formula-remove').click()
        await expect(page.getByTestId('report-builder-layout-1-formula-add')).toBeVisible()
        await page.getByTestId('report-builder-section-arrange').click()
        await expect(page.getByTestId('report-builder-arrange-width-mobile')).toBeVisible()
        expect(await smallButtons(page, BUILDER, CONTROLS)).toEqual([])
    })
})

test.describe('reports: the phone builder sheet fits its screen', () => {
    for (const phone of PHONES) {
        test(`at ${phone.name} Edit report shows its title row and Close in view, and Close closes it`, async ({
            page,
        }) => {
            await openPhoneReport(page, phone.size)
            await pressToolbar(page, 'report-edit-open', 'Edit report')
            const builder = page.getByTestId('report-builder')
            await expect(builder).toBeVisible()
            const title = builder.getByText('Edit report', { exact: true })
            const close = builder.getByTestId('report-builder-close')
            await expect.poll(() => fitsViewport(title, phone.size)).toBe(true)
            await expect.poll(() => fitsViewport(close, phone.size)).toBe(true)
            // The content takes the sheet's height, not the window's: from the
            // title row down to the footer's Save, all of it is inside the sheet.
            await expect.poll(() => fitsSheet(title, builder)).toBe(true)
            const save = builder.getByTestId('report-builder-save')
            await expect.poll(() => fitsSheet(save, builder)).toBe(true)
            await close.click()
            await expect(page.getByTestId('report-builder')).toBeHidden()
            await expect(page.getByTestId('report-title')).toBeVisible()
        })
    }
})
