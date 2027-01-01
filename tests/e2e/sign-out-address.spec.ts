// An address can hold what the user typed, such as a search. After the end of their session, the next person at this
// browser must not find it in the address bar or on the screen.

import type { Page } from '@playwright/test'
import { endSessionsOf } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    appShell,
    loginAs,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'

// A tray of `shortcutstub` shows the letter that its address names
const TRAY = '/a/shortcutstub/desk/1'
const ADDRESS = `${TRAY}?letter=one#part`

const letter = (page: Page) => page.getByRole('heading', { name: 'Letter one' })
const pathOnly = (url: URL) => url.pathname === TRAY && url.search === '' && url.hash === ''

/** The address has only its path, on the form and on the page that shows after the next sign-in. */
async function expectPathOnly(page: Page) {
    await expect(page.getByTestId('identifier')).toBeVisible()
    // the address is the subject: the form must show with the path alone
    await expect(page).toHaveURL(pathOnly)

    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Tray 1' })).toBeVisible()
    await expect(letter(page)).toHaveCount(0)
    // the address is the subject: the screen does not write the query back
    await expect(page).toHaveURL(pathOnly)
}

// full load: the first load with no session, of a link that a person opens
test('a first load with no session keeps its query and its # part', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password, { startAt: ADDRESS })

    await expect(letter(page)).toBeVisible()
    // the address is the subject: the sign-in keeps the query and the `#` part of the link
    await expect(page).toHaveURL(url => url.search === '?letter=one' && url.hash === '#part')
})

test('the sign-out button leaves only the path', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password, { startAt: ADDRESS })
    await expect(letter(page)).toBeVisible()
    const entries = await page.evaluate(() => history.length)

    await signOut(page)
    // the address is the subject: wait for the replace before the count
    await expect(page).toHaveURL(pathOnly)
    // The entry with the query is gone from the history: the path is in its place, not after it
    expect(await page.evaluate(() => history.length)).toBe(entries)
    await expectPathOnly(page)
})

test('an end of the session by the server leaves only the path', async ({
    page,
    server,
    newMember,
}) => {
    const { id, email, password } = await newMember()
    await loginAs(page, email, password, { startAt: ADDRESS })
    await expect(letter(page)).toBeVisible()

    await endSessionsOf(server, id)
    await expectPathOnly(page)
})

// full load: the second tab opens the same address with the session of the first one
test('a sign-out in another tab leaves only the path', async ({ context, newMember }) => {
    const { email, password } = await newMember()
    const first = await context.newPage()
    await loginAs(first, email, password)
    const second = await context.newPage()
    await second.goto(ADDRESS)
    await expect(letter(second)).toBeVisible()

    await signOut(first)
    await expectPathOnly(second)
})
