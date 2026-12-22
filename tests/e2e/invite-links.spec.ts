import type { Page } from '@playwright/test'
import {
    acceptInvite,
    inviteAsOwner,
    NEW_PASSWORD,
    requireMfa,
    resetLinkAsOwner,
    setPassword,
} from './harness/accounts'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import { appShell, clearSession, loginAs, signInWith } from './helpers'

const INVALID_LINK = 'This link is no longer valid'

const hashOf = (page: Page) => page.evaluate(() => location.hash)

test('an invite link signs the new user in, one time', async ({ page, server, browser }) => {
    const { email, path } = await inviteAsOwner(server, 'member')
    await page.goto(path)
    // The token leaves the address, where the history and a copied link would keep it
    await expect.poll(() => hashOf(page)).toBe('')
    await expect(page.getByText(email)).toBeVisible()
    await acceptInvite(page)
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByTestId('shell-user')).toHaveText(email)

    const again = await browser.newPage()
    await again.goto(`${server.url}${path}`)
    await expect(again.getByText(INVALID_LINK)).toBeVisible()
    await again.close()
})

test('a second link in the same tab opens its own invite', async ({ page, server }) => {
    const first = await inviteAsOwner(server, 'member')
    const second = await inviteAsOwner(server, 'member')
    await page.goto(first.path)
    await expect(page.getByText(first.email)).toBeVisible()
    // Only the part after `#` changes, so the browser loads no page
    await page.goto(second.path)
    await expect(page.getByText(second.email)).toBeVisible()
    await expect.poll(() => hashOf(page)).toBe('')
})

test('an invite page with no token tells that the link is not valid', async ({ page }) => {
    await page.goto('/a/accept-invite')
    await expect(page.getByText(INVALID_LINK)).toBeVisible()
    await page.getByRole('button', { name: 'Go to sign in' }).click()
    await expect(page.getByTestId('identifier')).toBeVisible()
})

test('a password that is short, or typed in two ways, stays on the form', async ({
    page,
    server,
}) => {
    const { path } = await inviteAsOwner(server, 'member')
    await page.goto(path)
    await page.getByTestId('name').fill('Invited User')
    await setPassword(page, 'Short123')
    await expect(page.getByText('Use at least 12 characters', { exact: true })).toBeVisible()
    await page.getByTestId('password').fill(NEW_PASSWORD)
    await page.getByTestId('password-submit').click()
    await expect(page.getByText('The passwords are not the same', { exact: true })).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
})

test('a reset link sets a new password', async ({ page, server }) => {
    const { email, path } = await resetLinkAsOwner(server)
    await page.goto(path)
    await expect.poll(() => hashOf(page)).toBe('')
    await setPassword(page, 'Changed1234567!')
    await expect(page.getByTestId('sign-in-notice')).toContainText('Your new password is set')

    await signInWith(page, email, NEW_PASSWORD)
    await expect(page.getByTestId('sign-in-error')).toContainText('Failed to authenticate')
    await clearSession(page)
    await loginAs(page, email, 'Changed1234567!')
})

test('a reset token that the server does not know shows a message', async ({ page }) => {
    await page.goto('/a/reset-password#token=not-a-real-token')
    await setPassword(page, 'Changed1234567!')
    await expect(page.getByTestId('reset-error')).toContainText(INVALID_LINK)
})

test('the sign-in form asks for a reset mail, with the same answer for each address', async ({
    page,
}) => {
    await page.goto('/')
    await page.getByTestId('forgot-password-link').click()
    await page.getByTestId('reset-email').fill('nobody@example.com')
    await page.getByTestId('reset-submit').click()
    await expect(page.getByTestId('reset-sent')).toContainText('If an account exists')
    await page.getByTestId('reset-back').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
})

test('a server that requires a second factor sets it up after the invite', async ({
    page,
    startSecondServer,
}) => {
    // A server of its own: the setting is for each user of the server
    const server = await startSecondServer()
    const { path } = await inviteAsOwner(server, 'member')
    await requireMfa(server)
    await page.goto(`${server.url}${path}`)
    await acceptInvite(page)
    await page.getByTestId('enroll-totp').click()
    const secret = await page.getByTestId('totp-secret').innerText()
    await page.getByTestId('totp-confirm-code').fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()

    // The codes show one time, so the app waits until the user has them
    await expect(page.getByTestId('recovery-codes')).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
    await page.getByTestId('recovery-codes-done').click()
    await expect(appShell(page)).toBeVisible()
})
