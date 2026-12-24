// The messages and the notice of the connection show above each layer. A press on them closes no layer.
// `notices.test.ts` has the order on native.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login, openSettingsItem, PHONE } from './helpers'
import { serverSwitch } from './server-switch'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const card = (page: Page) => page.getByTestId('toast-card')
const newLabel = (page: Page) => page.getByRole('dialog', { name: 'New label', exact: true })

for (const { layout, viewport } of [
    { layout: 'a dialog', viewport: { width: 1280, height: 720 } },
    { layout: 'a sheet of a phone', viewport: PHONE },
]) {
    test(`a message above ${layout} goes away with a press, and the layer stays`, async ({
        page,
    }) => {
        const writes = await holdWrites(page)
        await login(page, { startAt: '/a/settings/appearance' })
        await expect(page.getByTestId('theme-system')).toBeChecked()
        writes.start()
        await page.getByTestId('theme-dark').click()
        await writes.arrived()
        await openSettingsItem(page, 'Labels')
        await page.setViewportSize(viewport)
        await button(page, 'New label').click()
        const name = newLabel(page).getByRole('textbox', { name: 'Name', exact: true })
        await name.fill('Urgent')

        await writes.refuse('forbidden')
        await expect(card(page)).toBeVisible()
        // Playwright presses only what no other element covers
        await card(page).getByText('Something went wrong').click()
        await expect(card(page)).toBeVisible()
        await button(page, 'Dismiss notification').click()
        await expect(card(page)).toHaveCount(0)
        await expect(name).toHaveValue('Urgent')
    })
}

test('the notice of the connection above a dialog opens its options, and the dialog stays', async ({
    page,
}) => {
    const down = await serverSwitch(page)
    await login(page)
    await openSettingsItem(page, 'Labels')
    await button(page, 'New label').click()
    await expect(newLabel(page)).toBeVisible()
    await down.start()
    await button(page, "Can't reach the server. Tap for options").click()
    const options = page.getByTestId('connection-options')
    await expect(options).toBeVisible()
    await down.stop()
    await page.keyboard.press('Escape')
    await expect(options).toHaveCount(0)
    await expect(newLabel(page)).toBeVisible()
})
