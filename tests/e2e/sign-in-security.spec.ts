// "Require two-step verification". Only a superuser can read and change it, so the owner of the seed gets no link. A test
// that changes it has a server of its own: the setting is for each user of the server.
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
} from './helpers'

const SUPERUSER = { email: 'admin@tinycld.org', password: 'AdminPass1234!' }

const requireSwitch = (page: Page) => page.getByTestId('require-mfa-switch')

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the next sign-in asks for a second factor, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await page.setViewportSize(viewport)
        await loginAs(page, SUPERUSER.email, SUPERUSER.password, { startAt: server.url })
        await openSettingsItem(page, 'Sign-in security')
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'false')

        await askForProof(page, '/api/auth/admin/settings')
        await requireSwitch(page).click()
        // This person has no second factor
        await expect(page.getByTestId('require-mfa-own')).toContainText('your next sign-in')
        await page.getByTestId('require-mfa-confirm').click()
        await page.getByTestId('reauth-password').fill(SUPERUSER.password)
        await page.getByTestId('reauth-submit').click()
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')

        // The person stays signed in
        await page.reload()
        await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')
        await signOut(page)
        await signInWith(page, SUPERUSER.email, SUPERUSER.password)
        await expect(page.getByTestId('enroll-step')).toBeVisible()
    })
}

test('the setting goes off again', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await loginAs(page, SUPERUSER.email, SUPERUSER.password, { startAt: server.url })
    await openSettingsItem(page, 'Sign-in security')
    await requireSwitch(page).click()
    await page.getByTestId('require-mfa-confirm').click()
    await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await requireSwitch(page).click()
    await page.getByTestId('require-mfa-confirm').click()
    await expect(requireSwitch(page)).toHaveAttribute('aria-checked', 'false')
    await signOut(page)
    await signInWith(page, SUPERUSER.email, SUPERUSER.password)
    await expect(appShell(page)).toBeVisible()
})

test('an owner who does not manage the server has no link, and the page refuses', async ({
    page,
}) => {
    await login(page, { startAt: '/a/settings/sign-in-security' })
    await expect(
        page.getByText('Only a person who manages the server can change this.')
    ).toBeVisible()
    await expect(requireSwitch(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-link-system-sign-in-security')).toHaveCount(0)
})
