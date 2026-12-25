// A press on a backdrop puts the focus on it in the browser. The surface that closes must still give the focus back to the
// element that opened it, or the next Tab starts at the top of the page.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, navigateToPackage, openSettingsItem, PHONE } from './helpers'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const builder = (page: Page) => page.getByTestId('rule-builder')
const nameOfRule = (page: Page) => page.getByTestId('rule-name')
const trigger = (page: Page) => button(page, /^Trigger: /)
const triggerRow = (page: Page) => page.getByTestId('trigger-option-core:manual')

/** Presses the corner that each surface leaves free. A backdrop takes no press before its enter animation starts. */
async function pressBackdrop(page: Page) {
    const running = () =>
        document.getAnimations().filter(({ playState }) => playState === 'running').length
    await expect.poll(() => page.evaluate(running)).toBe(0)
    await page.mouse.click(5, 5)
}

async function openBuilder(page: Page) {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rule-new').click()
    await expect(nameOfRule(page)).toBeFocused()
}

for (const [size, viewport] of [
    ['a desktop', { width: 1280, height: 800 }],
    ['a phone', PHONE],
] as const) {
    test.describe(`on ${size}, a dialog above another one`, () => {
        test.use({ viewport })

        test('gives the lower one its first focus when it took its opener away', async ({
            page,
        }) => {
            const stamps = dialog(page, 'Stamps')
            const stamp = (name: string) => page.getByTestId(`stub-stamp-${name}`)
            await login(page)
            await navigateToPackage(page, 'shortcutstub')
            await page.getByTestId('stub-open-desk').click()
            await page.getByTestId('stub-open-stamps').click()
            await expect(stamps.locator(':focus')).toHaveCount(1)
            const first = await page.evaluateHandle(() => document.activeElement)
            const isFirstFocused = () =>
                page.evaluate(element => document.activeElement === element, first)

            await stamp('green').click()
            const question = dialog(page, 'Remove the stamp')
            await question.getByRole('button', { name: 'Remove', exact: true }).click()
            await expect(question).toHaveCount(0)
            await expect(stamp('green')).toHaveCount(0)
            await expect.poll(isFirstFocused).toBe(true)

            await page.keyboard.press('Escape')
            await expect(stamps).toHaveCount(0)
            await expect(page.getByTestId('stub-open-stamps')).toBeFocused()
        })
    })

    test.describe(`on ${size}, a press on the backdrop gives the focus back`, () => {
        test.use({ viewport })

        test('from a dialog, a drawer, and a dialog above the drawer', async ({ page }) => {
            await login(page)
            await openSettingsItem(page, 'Groups')
            const newGroup = button(page, 'New group')
            await newGroup.click()
            await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused()
            await pressBackdrop(page)
            await expect(dialog(page, 'New group')).toHaveCount(0)
            await expect(newGroup).toBeFocused()

            const name = `Focus on ${size}`
            await newGroup.click()
            await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
            await page.keyboard.press('Enter')
            const drawer = dialog(page, name)
            await expect(drawer).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(drawer).toHaveCount(0)

            const row = page.getByTestId(`group-row-${name}`)
            await row.click()
            const remove = drawer.getByRole('button', { name: 'Delete group', exact: true })
            await remove.click()
            await expect(dialog(page, 'Delete group')).toBeVisible()
            await pressBackdrop(page)
            await expect(dialog(page, 'Delete group')).toHaveCount(0)
            await expect(remove).toBeFocused()
            await pressBackdrop(page)
            await expect(drawer).toHaveCount(0)
            await expect(row).toBeFocused()
        })

        test('from a menu in a dialog', async ({ page }) => {
            await openBuilder(page)
            await trigger(page).click()
            await expect(triggerRow(page)).toBeVisible()
            await pressBackdrop(page)
            await expect(triggerRow(page)).toHaveCount(0)
            await expect(trigger(page)).toBeFocused()
            await pressBackdrop(page)
            await expect(builder(page)).toHaveCount(0)
            await expect(page.getByTestId('rule-new')).toBeFocused()
        })

        test('from a dialog that first asks a question', async ({ page }) => {
            await openBuilder(page)
            await nameOfRule(page).fill('Draft')
            await pressBackdrop(page)
            const question = dialog(page, 'Discard changes?')
            await question.getByRole('button', { name: 'Keep editing', exact: true }).click()
            await expect(question).toHaveCount(0)
            await expect(builder(page)).toBeFocused()

            await pressBackdrop(page)
            await question.getByRole('button', { name: 'Discard', exact: true }).click()
            await expect(builder(page)).toHaveCount(0)
            await expect(page.getByTestId('rule-new')).toBeFocused()

            // The same with Escape, which leaves the focus in the field
            await page.getByTestId('rule-new').click()
            await nameOfRule(page).fill('Draft')
            await page.keyboard.press('Escape')
            await question.getByRole('button', { name: 'Discard', exact: true }).click()
            await expect(builder(page)).toHaveCount(0)
            await expect(page.getByTestId('rule-new')).toBeFocused()
        })
    })
}

test('a press on a field closes the menu above it, and the field keeps the focus', async ({
    page,
}) => {
    await openBuilder(page)
    await trigger(page).click()
    await expect(triggerRow(page)).toBeVisible()
    await nameOfRule(page).click()
    await expect(triggerRow(page)).toHaveCount(0)
    await nameOfRule(page).pressSequentially('Mine')
    await expect(nameOfRule(page)).toBeFocused()
    await expect(nameOfRule(page)).toHaveValue('Mine')
})
