// A menu on a phone is a sheet. A phone can have a keyboard, so the keys of a menu must work there too.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { layoutSizeOf, login, openSettingsItem, PHONE } from './helpers'

async function openTriggerMenu(page: Page) {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await page.setViewportSize(PHONE)
    await page.getByTestId('rule-new').click()
    await page.getByRole('button', { name: /^Trigger: / }).click()
    const menu = page.getByRole('dialog', { name: 'Trigger', exact: true })
    await expect(menu).toBeVisible()
    return menu
}

test.describe('with a finger', () => {
    test.use({ hasTouch: true })

    test('each row of a menu on a phone is 44 px high', async ({ page }) => {
        const rows = (await openTriggerMenu(page)).getByRole('menuitem')
        await expect(rows).not.toHaveCount(0)
        for (const row of await rows.all()) {
            expect((await layoutSizeOf(row)).height).toBeGreaterThanOrEqual(44)
        }
    })
})

test('Space chooses a row of a menu on a phone', async ({ page }) => {
    const menu = await openTriggerMenu(page)
    const manual = page.getByTestId('trigger-option-core:manual')
    const label = await manual.innerText()
    await manual.focus()
    await page.keyboard.press('Space')
    await expect(menu).toHaveCount(0)
    await expect(page.getByRole('button', { name: `Trigger: ${label}` })).toBeVisible()
})

test('the keys of a menu work on a phone, and Enter chooses the row', async ({ page }) => {
    const menu = await openTriggerMenu(page)
    const rows = menu.getByRole('menuitem')
    const manual = page.getByTestId('trigger-option-core:manual')
    // The first key comes while the focus is where the sheet puts it at the open
    await expect(menu.locator(':focus')).toHaveCount(1)
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(rows.first()).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(rows.last()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(rows.first()).toBeFocused()

    const label = await manual.innerText()
    // Each press goes to the next row with this letter
    await expect(async () => {
        await page.keyboard.press(label.charAt(0).toLowerCase())
        await expect(manual).toBeFocused({ timeout: 100 })
    }).toPass()
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect(page.getByRole('button', { name: `Trigger: ${label}` })).toBeVisible()
})
