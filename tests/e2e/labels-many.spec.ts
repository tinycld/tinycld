// The list of the labels holds only the rows on the screen. The 300 shared labels come from the seed `test-many-labels`,
// which no other spec has: each page of the worker's server would show them. The dialog with the same list is on the page
// of the fixture package `automationstub`, because core itself puts labels on no record.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, navigateToPackage, openSettingsItem, PHONE } from './helpers'

test.use({ seedEnv: 'test-many-labels' })

const rows = (page: Page) => page.getByTestId(/^label-row-/)
const row = (page: Page, name: string) => page.getByTestId(`label-row-${name}`)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name' })

async function openLabels(page: Page) {
    await openSettingsItem(page, 'Labels')
    await expect(row(page, 'Label 001')).toBeVisible()
}

/** Scrolls with the wheel over the list, as a person does. */
async function scrollTo(page: Page, target: Locator) {
    await rows(page).first().hover()
    await expect(async () => {
        await page.mouse.wheel(0, 5_000)
        await expect(target).toBeInViewport({ ratio: 1, timeout: 200 })
    }).toPass()
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

for (const { size, viewport, last } of [
    { size: 'a wide screen', viewport: { width: 1280, height: 800 }, last: 'Label 300' },
    // The other test deletes the last label, on the same server or on another one
    { size: 'a phone', viewport: PHONE, last: 'Label 299' },
]) {
    test.describe(`on ${size}`, () => {
        test.use({ viewport })

        test('the last label can be changed and deleted, and the focus follows it', async ({
            page,
        }) => {
            await login(page)
            await openLabels(page)
            expect(await rows(page).count()).toBeLessThan(60)

            await scrollTo(page, row(page, last))
            await button(page, `Edit label ${last}`).click()
            await nameInput(page).press('Escape')
            await expect(button(page, `Edit label ${last}`)).toBeFocused()

            // The new name moves the row to the start of the list, which is not in the page now
            await button(page, `Edit label ${last}`).click()
            const first = `A ${last}`
            await nameInput(page).fill(first)
            await nameInput(page).press('Enter')
            await expect(button(page, `Edit label ${first}`)).toBeFocused()
            await expect(row(page, first)).toBeInViewport({ ratio: 1 })

            await button(page, `Edit label ${first}`).click()
            await nameInput(page).fill(last)
            await nameInput(page).press('Enter')
            await expect(button(page, `Edit label ${last}`)).toBeFocused()
            await expect(row(page, last)).toBeInViewport({ ratio: 1 })

            await button(page, `Delete label ${last}`).click()
            await button(page, 'Delete').click()
            await expect(row(page, last)).toHaveCount(0)
            await expect(button(page, 'New label')).toBeFocused()
            await expect(button(page, 'New label')).toBeInViewport({ ratio: 1 })
        })

        test('the dialog of a package shows the list, no higher than the screen', async ({
            page,
        }) => {
            await login(page)
            await navigateToPackage(page, 'automationstub')
            await button(page, 'Manage labels').click()
            const dialog = page.getByRole('dialog', { name: 'Labels' })
            await expect(row(page, 'Label 001')).toBeInViewport({ ratio: 1 })
            await expect(dialog).toBeInViewport({ ratio: 1 })
            expect((await boxOf(dialog)).height).toBeGreaterThan(viewport.height / 2)
            expect(await rows(page).count()).toBeLessThan(60)
            await scrollTo(page, row(page, 'Label 298'))
            await button(page, 'Edit label Label 298').click()
            await expect(nameInput(page)).toHaveValue('Label 298')
            await nameInput(page).press('Escape')
            await expect(button(page, 'Edit label Label 298')).toBeFocused()
        })
    })
}

test('Tab goes through the rows in their order, also those that were not in the page', async ({
    page,
}) => {
    await login(page)
    await openLabels(page)
    await button(page, 'New label').focus()
    await expect(row(page, 'Label 060')).toHaveCount(0)
    for (let index = 1; index <= 60; index++) {
        const name = `Label ${String(index).padStart(3, '0')}`
        await page.keyboard.press('Tab')
        await expect(button(page, `Edit label ${name}`)).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(button(page, `Delete label ${name}`)).toBeFocused()
    }
})
