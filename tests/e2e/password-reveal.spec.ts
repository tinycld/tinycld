import { expect, type Locator, type Page, test } from '@playwright/test'
import { login, TEST_USER_PASSWORD } from './helpers'

// Every secret field has an eye button that shows the typed text and hides it
// again. The login field is its own input; every other secret field uses the
// form TextInput, so the change-password form covers those.

async function expectRevealToggles(input: Locator, button: Locator) {
    await expect(input).toHaveAttribute('type', 'password')
    await expect(button).toHaveAttribute('aria-pressed', 'false')

    await button.click()
    // react-native-web writes no type attribute for a plain text input.
    await expect(input).not.toHaveAttribute('type', 'password')
    await expect(button).toHaveAttribute('aria-pressed', 'true')

    await button.click()
    await expect(input).toHaveAttribute('type', 'password')
}

async function openChangePassword(page: Page) {
    await page.getByLabel('User menu').click()
    await page.getByRole('menu').getByText('Settings', { exact: true }).click()
    const accountGroup = page.getByText('Account', { exact: true }).locator('..')
    await accountGroup.getByText('Security', { exact: true }).click()
    await page.getByText('Change password').click()
}

test('the login password field shows and hides the typed password', async ({ page }) => {
    // Signed out, so no realtime client exists to track.
    await page.goto('/')
    const input = page.getByTestId('login-password')
    await input.fill(TEST_USER_PASSWORD)

    await expectRevealToggles(input, page.getByRole('button', { name: 'Show password' }))
    await expect(input).toHaveValue(TEST_USER_PASSWORD)
})

test('a form password field shows and hides the typed password', async ({ page }) => {
    await login(page)
    await openChangePassword(page)
    const input = page.getByTestId('oldPassword')
    await input.fill('NotSaved1234!')

    await expectRevealToggles(input, page.getByTestId('oldPassword-reveal'))
    await expect(page.getByTestId('password')).toHaveAttribute('type', 'password')
})
