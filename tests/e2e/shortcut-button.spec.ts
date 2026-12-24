// `ShortcutButton`, through the dialogs of the labels and the save of the storage limit. A member of the test's own makes
// labels, so the shared accounts keep none. The "⌘C does not show the hint" rule is in `modifier-held.test.ts`: to prove
// that a hint does not appear, a spec would need a fixed wait. A disabled button that leaves the key alone is in
// `button-shortcut.test.ts`: here the guard of the form would hide a broken guard of the shortcut.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, loginAs, openSettingsItem, PHONE } from './helpers'

const IS_MAC = process.platform === 'darwin'
const MODIFIER = IS_MAC ? 'Meta' : 'Control'
const SUBMIT_HINT = IS_MAC ? '⌘↵' : 'Ctrl+↵'
const SAVE_HINT = IS_MAC ? '⌘S' : 'Ctrl+S'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name' })
const row = (page: Page, name: string) => page.getByTestId(`label-row-${name}`)

async function openNewLabel(page: Page) {
    await button(page, 'New label').click()
    await expect(nameInput(page)).toBeFocused()
}

async function makeLabel(page: Page, name: string) {
    await openNewLabel(page)
    await nameInput(page).fill(name)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(row(page, name)).toBeVisible()
}

/** Only the shortcut can answer: the dialog of a delete has no field that submits on Enter. */
async function deleteWithShortcut(page: Page, name: string) {
    await button(page, `Delete label ${name}`).click()
    await expect(page.getByRole('dialog')).toContainText(name)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(row(page, name)).toHaveCount(0)
}

test.describe('the labels of a new member', () => {
    test.beforeEach(async ({ page, newMember }) => {
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        await openSettingsItem(page, 'Labels')
    })

    test('⌘/Ctrl+Enter saves a dialog and confirms a delete', async ({ page }) => {
        await makeLabel(page, 'Saved')
        await deleteWithShortcut(page, 'Saved')
    })

    test('holding the modifier shows the shortcut without resizing the button', async ({
        page,
    }) => {
        await openNewLabel(page)
        const save = button(page, 'Save')
        const hint = save.getByTestId('shortcut-hint')
        await expect(hint).toBeHidden()
        const before = await save.boundingBox()

        await page.keyboard.down(MODIFIER)
        await expect(hint).toBeVisible()
        await expect(hint).toHaveText(SUBMIT_HINT)
        const during = await save.boundingBox()
        expect(during?.width).toBe(before?.width)
        expect(during?.height).toBe(before?.height)

        await page.keyboard.up(MODIFIER)
        await expect(hint).toBeHidden()
    })

    // Below the mobile breakpoint a dialog is a sheet, which has a layer of shortcuts of its own
    test('the shortcut answers a dialog that is a sheet on a phone', async ({ page }) => {
        await makeLabel(page, 'Phone')
        await page.setViewportSize(PHONE)
        await deleteWithShortcut(page, 'Phone')
    })
})

// A disabled button's shortcut does nothing, so its tooltip must not offer it. The limit is not saved.
test('the tooltip and aria-keyshortcuts name the shortcut only while the button is enabled', async ({
    page,
}) => {
    await login(page)
    await openSettingsItem(page, 'Storage')
    const limit = page.getByRole('textbox', { name: 'Limit (GB)', exact: true })
    const save = button(page, 'Save Limit')
    const tooltip = page.locator('.tinycld-tooltip', { has: save })
    await expect(save).toBeDisabled()
    await expect(tooltip).toHaveCount(1)
    await expect(tooltip).not.toHaveAttribute('data-tooltip')

    await limit.fill('7')
    await expect(save).toBeEnabled()
    await expect(save).toHaveAttribute('aria-keyshortcuts', `${MODIFIER}+s`)
    await expect(tooltip).toHaveAttribute('data-tooltip', `Save Limit ${SAVE_HINT}`)
})
