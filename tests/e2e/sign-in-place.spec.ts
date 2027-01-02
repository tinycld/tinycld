// Where a person starts after a sign-out in another tab of the same browser: the sign-in form keeps the address of the
// person who left. That person returns to the page. Another person starts at the landing page.
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    openAccountSecurity,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

const SECURITY = /\/a\/settings\/security$/

async function signOutInAnotherTab(context: BrowserContext) {
    const other = await context.newPage()
    // full load: a new tab of the browser
    await other.goto('/')
    await signOut(other)
    await other.close()
}

async function leaveAtSecurity(page: Page, context: BrowserContext) {
    await login(page)
    await openAccountSecurity(page)
    // the address is the subject: the sign-in form keeps it
    await expect(page).toHaveURL(SECURITY)
    await signOutInAnotherTab(context)
    await expect(page.getByTestId('identifier')).toBeVisible()
}

async function signInAnother(page: Page) {
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    // the address is the subject: it must not be that of the person who left
    await expect(page).not.toHaveURL(SECURITY)
    await expect(page.getByTestId('change-password')).toHaveCount(0)
}

test('another person starts at the landing page', async ({ page, context }) => {
    await leaveAtSecurity(page, context)
    await signInAnother(page)
})

test('another person starts at the landing page after a reload of the sign-in form', async ({
    page,
    context,
}) => {
    await leaveAtSecurity(page, context)
    await page.reload()
    await expect(page.getByTestId('identifier')).toBeVisible()
    await signInAnother(page)
})

test('the same person returns to the page', async ({ page, context }) => {
    await leaveAtSecurity(page, context)
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(page.getByTestId('change-password')).toBeVisible()
    // the address is the subject: the same person is on it again
    await expect(page).toHaveURL(SECURITY)
})
