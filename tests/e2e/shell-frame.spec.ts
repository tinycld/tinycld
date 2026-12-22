import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { appShell, login, openUserMenu } from './helpers'

const PHONE = { width: 390, height: 844 }

const root = (page: Page) => page.locator('html')

test('the theme follows the device until the user chooses one', async ({
    startSecondServer,
    page,
}) => {
    // A server of its own: the test needs a user with no choice
    const { url } = await startSecondServer()
    await page.emulateMedia({ colorScheme: 'dark' })
    await login(page, { startAt: `${url}/a/settings` })
    await expect(root(page)).toHaveClass(/\bdark\b/)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(root(page)).not.toHaveClass(/\bdark\b/)

    await page.getByTestId('theme-dark').click()
    await expect(root(page)).toHaveClass(/\bdark\b/)
    await page.getByTestId('theme-system').click()
    await expect(root(page)).not.toHaveClass(/\bdark\b/)
})

test('the More drawer of a phone closes with Escape and with a press beside it', async ({
    page,
}) => {
    await page.setViewportSize(PHONE)
    await login(page)
    const drawer = page.getByTestId('more-drawer')

    await openUserMenu(page)
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(page.getByTestId('nav-more')).toBeFocused()

    await openUserMenu(page)
    await expect(drawer).toBeVisible()
    const beside = page.getByRole('button', { name: 'Close', exact: true })
    await beside.click({ position: { x: PHONE.width / 2, y: 40 } })
    await expect(drawer).toHaveCount(0)
    await expect(appShell(page)).toBeVisible()

    await openUserMenu(page)
    await drawer.getByText('Settings').click()
    await expect(page).toHaveURL(/\/a\/settings$/)
    await expect(drawer).toHaveCount(0)
})
