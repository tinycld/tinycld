// A picker can show a record that the person cannot choose, with the reason. The picker of `automationstub` gives one for
// a gizmo of another person in an action, and none in a condition. The seed `test-watchedgizmos` has such a gizmo.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem, PHONE } from './helpers'
import { addAction, button, newRule, param, ruleBuilder, saveRule } from './rules-helpers'

test.use({ seedEnv: 'test-watchedgizmos' })

const REASON = 'You can only watch this gizmo.'
const value = (page: Page) => button(ruleBuilder(page), /^Condition value: /)
const gizmo = (page: Page) => button(param(page, 'gizmo'), /^Gizmo: /)
const option = (page: Page, title: string) =>
    page.getByRole('menuitem', { name: new RegExp(`^${title}`) })

async function startRule(page: Page, name: string) {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await newRule(page, name, 'automationstub:gizmo-paired')
}

async function expectRefused(page: Page, picker: Locator) {
    const watched = option(page, 'Watched gizmo')
    await expect(watched).toBeDisabled()
    await expect(watched).toContainText(REASON)
    // The second line of the row stays, after the reason
    await expect(watched).toContainText('Twin of Alpha gizmo')
    await expect(watched).toHaveAccessibleName(new RegExp(`Watched gizmo.*${REASON}`))
    await expect(option(page, 'Alpha gizmo')).toBeEnabled()
    // A press does nothing: the menu stays, and the picker has no record. The sheet of a phone slides in first
    await expect(watched).toBeInViewport({ ratio: 1 })
    await watched.click({ force: true })
    await watched.press('Enter')
    await expect(watched).toBeVisible()
    await expect(picker).toHaveText('Select…')
}

for (const { size, viewport } of [
    { size: 'wide', viewport: undefined },
    { size: 'phone', viewport: PHONE },
]) {
    test(`shows a gizmo that an action cannot take, and a condition takes it (${size})`, async ({
        page,
    }) => {
        if (viewport) await page.setViewportSize(viewport)
        await startRule(page, `Watches ${size}`)
        await button(ruleBuilder(page), /^Field: /).click()
        await page.getByTestId('condition-field-option-twin').click()
        await value(page).click()
        await expect(option(page, 'Watched gizmo')).toBeEnabled()
        await expect(option(page, 'Watched gizmo')).not.toContainText(REASON)
        await option(page, 'Watched gizmo').click()
        await expect(value(page)).toHaveAccessibleName('Condition value: Watched gizmo')

        await addAction(page, 'automationstub:follow-gizmo')
        await gizmo(page).click()
        await expectRefused(page, gizmo(page))
        // The same after a search on the server
        await page.getByRole('textbox', { name: 'Search' }).fill('watched')
        await expect(option(page, 'Alpha gizmo')).toHaveCount(0)
        await expect(option(page, 'Watched gizmo')).toBeDisabled()
        // The keys reach the refused row, so that a screen reader reads its name and the reason. A person who sees it
        // must see where the keys are, in both themes
        const watched = option(page, 'Watched gizmo')
        const background = () => watched.evaluate(row => getComputedStyle(row).backgroundColor)
        for (const colorScheme of ['dark', 'light'] as const) {
            await page.emulateMedia({ colorScheme })
            await page.getByRole('textbox', { name: 'Search' }).focus()
            const unfocused = await background()
            await page.getByRole('textbox', { name: 'Search' }).press('ArrowDown')
            await expect(watched).toBeFocused()
            await expect(watched).not.toHaveCSS('background-color', unfocused)
        }
        await page.keyboard.press('Enter')
        await expect(option(page, 'Watched gizmo')).toBeFocused()
        await page.getByRole('textbox', { name: 'Search' }).fill('alpha')
        await option(page, 'Alpha gizmo').click()
        await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Alpha gizmo')
        await saveRule(page)
    })
}
