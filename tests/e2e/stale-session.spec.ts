import type { Page } from '@playwright/test'
import { endSessionsOf, newMemberOf } from './harness/accounts'
import { expect, test } from './harness/test'
import { appShell, expectSignedInAs, loginAs, signInWith } from './helpers'

// The browser keeps the id of the last user in its storage, so a dead session must not look like a signed-in one: such
// a page has a frame, no rows, and refuses each write.

interface Account {
    email: string
    password: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Opens the app again after a time in which it was closed. */
// full load: the subject is a load of the app with a dead session
async function expectSignInForm(page: Page, { email, password }: Account, address = '/') {
    await page.goto(address)
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
    // The second load reads what the first one left
    await page.reload()
    await expect(page.getByTestId('identifier')).toBeVisible()

    await signInWith(page, email, password)
    await expectSignedInAs(page, email)
}

// full load: `about:blank` closes the app, so that the next load starts with what the browser kept
test('a session whose cookie is gone leads to the sign-in form', async ({ page, newMember }) => {
    const member = await newMember()
    await loginAs(page, member.email, member.password)
    await page.goto('about:blank')
    await page.context().clearCookies()
    await expectSignInForm(page, member)
})

// full load: the app is closed (`about:blank`) while the clock of the server moves, and then loads again
test('an expired session leads to the sign-in form', async ({ page, startSecondServer }) => {
    // A server of its own: the move of the clock ends each session of the server
    const server = await startSecondServer()
    const member = await newMemberOf(server)
    await page.goto(server.url)
    await signInWith(page, member.email, member.password)
    await expectSignedInAs(page, member.email)
    await page.goto('about:blank')

    // A session ends after 30 days with no use (`auth.sessionIdleDays`). One day before, it lives, and this use starts
    // the 30 days again
    await server.clock.advance(29 * DAY_MS)
    await page.goto(server.url)
    await expectSignedInAs(page, member.email)
    await page.goto('about:blank')
    await server.clock.advance(31 * DAY_MS)

    // The browser has the real time, so it still sends its cookie
    expect((await page.context().cookies()).length).toBeGreaterThan(0)
    await expectSignInForm(page, member, server.url)
})

// An administrator ends the sessions of a user
// full load: `about:blank` closes the app, so that the next load starts with what the browser kept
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
