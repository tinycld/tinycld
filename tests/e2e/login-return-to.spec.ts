import { expect, test } from './harness/test'
import { appShell, login } from './helpers'

test('signing in from a deep link lands on the attempted route', async ({ page }) => {
    await login(page, { startAt: '/a/settings' })

    await expect(appShell(page)).toBeVisible()
    // The title comes from the page itself. The address is there before the page is.
    await expect(page).toHaveTitle('TinyCld: Test Organization — Settings')
    // the address is the subject: the sign-in keeps it
    await expect(page).toHaveURL(/\/a\/settings(?:[/?]|$)/)
})

test('signing in from a deep link to a settings screen lands on that screen', async ({ page }) => {
    await login(page, { startAt: '/a/settings/profile' })
    await expect(page.getByTestId('profile-name')).toBeVisible()
    // the address is the subject: the sign-in keeps it
    await expect(page).toHaveURL(/\/a\/settings\/profile(?:[/?]|$)/)
})

// The page shows the parts of its address, and it opens only after the sign-in
test('a deep link keeps its parameters through the sign-in', async ({ page }) => {
    await login(page, { startAt: '/a/settings/gizmos/colors' })
    await expect(page.getByText('There is no settings screen "gizmos/colors".')).toBeVisible()
    await page.getByTestId('settings-back').click()
    await expect(page.getByTestId('settings-index')).toBeVisible()
})

// The default package is the first one of the rail: in an e2e run, the fixture `shortcutstub`
test('signing in at the root still lands on the default package', async ({ page }) => {
    await login(page, { startAt: '/' })

    await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
    // the address is the subject: the root leads to the address of the package
    await expect(page).toHaveURL(/\/shortcutstub$/)
})
