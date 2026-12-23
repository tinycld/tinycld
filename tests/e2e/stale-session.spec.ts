import type { Page } from '@playwright/test'
import { endSessionsOf } from './harness/accounts'
import { expect, test } from './harness/test'
import { appShell, loginAs, shellUser, signInWith } from './helpers'

// The browser keeps the id of the last user in its storage, so a dead session must not look like a signed-in one: such
// a page has a frame, no rows, and refuses each write.

interface Account {
    email: string
    password: string
}

/** Opens the app again after a time in which it was closed. */
async function expectSignInForm(page: Page, { email, password }: Account) {
    await page.goto('/')
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
    // The second load reads what the first one left
    await page.reload()
    await expect(page.getByTestId('identifier')).toBeVisible()

    await signInWith(page, email, password)
    await expect(shellUser(page)).toHaveText(email)
}

test('a session whose cookie is gone leads to the sign-in form', async ({ page, newMember }) => {
    const member = await newMember()
    await loginAs(page, member.email, member.password)
    await page.goto('about:blank')
    await page.context().clearCookies()
    await expectSignInForm(page, member)
})

// The server refuses a session that is too old in the same way. A spec cannot make one: the clock of the test server
// does not move the time of the sessions.
test('a session that the server refuses leads to the sign-in form', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await loginAs(page, member.email, member.password)
    await page.goto('about:blank')
    await endSessionsOf(server, member.id)
    expect((await page.context().cookies()).length).toBeGreaterThan(0)
    await expectSignInForm(page, member)
})
