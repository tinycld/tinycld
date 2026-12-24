import type { Locator } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openAccountSecurity, TEST_USER_PASSWORD } from './helpers'

// Every secret field has an eye button that shows the typed text and hides it again. The login field is its own
// input; every other secret field uses the form TextInput, so the form that changes the password covers those.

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

test('the login password field shows and hides the typed password', async ({ page }) => {
    await page.goto('/')
    const input = page.getByTestId('login-password')
    await input.fill(TEST_USER_PASSWORD)

    await expectRevealToggles(input, page.getByRole('button', { name: 'Show password' }))
    await expect(input).toHaveValue(TEST_USER_PASSWORD)
})

test('a form password field shows and hides the typed password', async ({ page }) => {
    await login(page)
    await openAccountSecurity(page)
    await page.getByTestId('change-password').click()
    const input = page.getByTestId('password')
    await input.fill('NotSaved1234!')

    await expectRevealToggles(input, page.getByTestId('password-reveal'))
    await expect(page.getByTestId('confirmPassword')).toHaveAttribute('type', 'password')
})
