// The notifications that no client can ask for: more than 60 in an hour, a path to another site, and a row whose delivery
// failed. They come from the seed `test-notifications`. `use-notifications.test.ts` has the limits of the reads.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    login,
    loginAs,
    PHONE,
    SETTINGS_PATH,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'

test.use({ seedEnv: 'test-notifications' })

const bell = (page: Page) => page.getByTestId('notification-bell')
const list = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true })
const row = (page: Page, text: string) =>
    page.getByTestId('notification-row').filter({ hasText: text })

test('a row with a wrong path, and one whose delivery failed, open no page', async ({ page }) => {
    await login(page)
    await expect(bell(page)).toHaveAccessibleName('Notifications (4 unread)')
    await bell(page).click()
    await row(page, 'A path to another site').click()
    await expect(bell(page)).toHaveAccessibleName('Notifications (3 unread)')
    await row(page, 'A notification could not be delivered').click()
    await expect(bell(page)).toHaveAccessibleName('Notifications (2 unread)')
    await expect(list(page)).toBeVisible()
    await expect(list(page).getByRole('link')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe(SETTINGS_PATH)
    // Of a package that is not there
    const icon = (part: Locator) => part.locator('svg path').first().getAttribute('d')
    expect(await icon(row(page, 'From an app that is gone'))).toBe(await icon(bell(page)))
})

for (const { layout, size } of [
    { layout: 'wide', size: { width: 1280, height: 720 } },
    { layout: 'phone', size: PHONE },
]) {
    test(`a long word stays in its row: ${layout}`, async ({ page }) => {
        await page.setViewportSize(size)
        await login(page)
        if (layout === 'phone') await page.getByTestId('nav-more').click()
        await bell(page).click()
        const long = row(page, 'WWWW')
        await expect(long).toBeVisible()
        // Against the edge of the list, because the list can still slide in
        const { hidden, height, room } = await long.evaluate(element => {
            const box = element.getBoundingClientRect()
            const edge = element.closest('[role="dialog"]')?.getBoundingClientRect().right
            return {
                hidden: element.scrollWidth - element.clientWidth,
                height: box.height,
                room: (edge ?? 0) - box.right,
            }
        })
        expect(hidden).toBe(0)
        expect(room).toBeGreaterThan(0)
        // One line of the title, two of the text and one of the time
        expect(height).toBeLessThan(110)
        await expect(list(page).getByRole('button', { name: /^Dismiss W/ })).toBeInViewport({
            ratio: 1,
        })
    })
}

test('"Mark all read" also reads the rows that the list does not show', async ({ page }) => {
    const saves = watchSaves(page)
    await loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(bell(page)).toHaveAccessibleName('Notifications (99+ unread)')
    await bell(page).click()
    await expect(page.getByTestId('notification-row')).toHaveCount(50)
    await list(page).getByRole('button', { name: 'Mark all read', exact: true }).click()
    await expect(bell(page)).toHaveAccessibleName('Notifications')
    // 230 rows, and 200 in one write
    await expect.poll(() => saves.length).toBe(2)

    await page.reload()
    await bell(page).click()
    // The rows are there, so the count of the bell is there too
    await expect(page.getByTestId('notification-row')).toHaveCount(50)
    await expect(list(page).getByLabel('Unread', { exact: true })).toHaveCount(0)
    await expect(bell(page)).toHaveAccessibleName('Notifications')
})
