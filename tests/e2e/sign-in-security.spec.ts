// "Require two-step verification". The operator group `mfa` gives it, which the owner has: the owner of the seed does not
// manage the server. A test that changes it has a server of its own: the setting is for each user of the server.
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    signInWith,
    signOut,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

const requireSwitch = (page: Page) => page.getByTestId('require-mfa-switch')

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the next sign-in asks for a second factor, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await page.setViewportSize(viewport)
        await login(page, { startAt: server.url })
        await openSettingsItem(page, 'Sign-in security')
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'false')

        await askForProof(page, '/api/ferrobase/v1/operator/mfa')
        await requireSwitch(page).click()
        // This person has no second factor
        await expect(page.getByTestId('require-mfa-own')).toContainText('your next sign-in')
        await page.getByTestId('require-mfa-confirm').click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')

        // The person stays signed in
        await page.reload()
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')
        await signOut(page)
        await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
        await expect(page.getByTestId('enroll-step')).toBeVisible()
    })
}

test('the setting goes off again', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Sign-in security')
    await requireSwitch(page).click()
    await page.getByTestId('require-mfa-confirm').click()
    await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await requireSwitch(page).click()
    await page.getByTestId('require-mfa-confirm').click()
    await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'false')
    await signOut(page)
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
})

test('an admin has no link, and the page refuses', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password, { startAt: '/a/settings/sign-in-security' })
    await expect(page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(requireSwitch(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByTestId('settings-link-system-sign-in-security')).toHaveCount(0)
})
