import type { Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import {
    expectSignedInAs,
    login,
    loginAs,
    openUserMenu,
    PHONE,
    signInWith,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
} from './helpers'

// The list of servers on the web, with two servers that the user is signed in to. On native a switch changes the server
// in the running app. A browser opens the page of the other server, so the texts of the web are different.

const hostOf = (url: string) => new URL(url).host

/** The other server, under another host name: a cookie does not separate two ports of one host. */
async function startOther(startSecondServer: () => Promise<TestServer>): Promise<string> {
    return (await startSecondServer()).url.replace('127.0.0.1', 'localhost')
}

/** Adds `other` as a user does, and signs in there as the collaborator. */
async function addServer(page: Page, other: string) {
    const viewport = page.viewportSize() ?? PHONE
    // The More drawer of a phone opens the page of the servers in one step
    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await page.getByTestId('drawer-add-server').click()
    await page.setViewportSize(viewport)
    await page.getByTestId('server-address').fill(other)
    await page.getByTestId('connect-submit').click()
    // the address is the subject: the sign-in form of each server looks the same
    await expect(page).toHaveURL(`${other}/`)
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expectSignedInAs(page, TEST_COLLABORATOR_EMAIL)
}

const menuRow = (page: Page, url: string) =>
    page.getByRole('menu').getByRole('menuitem', { name: hostOf(url), exact: true })

const drawerRow = (page: Page, url: string) => page.getByTestId(`drawer-server-${hostOf(url)}`)

test('a sign-in on one server is no sign-in on the other, and ends none', async ({
    page,
    startSecondServer,
}) => {
    const other = await startOther(startSecondServer)
    await login(page)
    // `loginAs` fills the sign-in form, so the other server did not know the user
    await loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD, { startAt: other })
    // The first load of the first server again, as from a bookmark
    await page.goto('/')
    await expectSignedInAs(page, TEST_USER_EMAIL)
})

test.describe('in the User menu', () => {
    test('one server gives no list', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await expect(page.getByRole('menu').getByText('Sign out', { exact: true })).toBeVisible()
        await expect(page.getByRole('menu').getByText('Servers', { exact: true })).toHaveCount(0)
    })

    test('each server lists the other, marks its own row, and keeps its own user', async ({
        page,
        server,
        startSecondServer,
    }) => {
        const other = await startOther(startSecondServer)
        await login(page)
        await addServer(page, other)

        // The other server got the name of the first one from the switch
        await openUserMenu(page)
        await expect(page.getByRole('menu').getByText('Servers', { exact: true })).toBeVisible()
        // An icon, and the check mark of the current server
        await expect(menuRow(page, other).locator('svg')).toHaveCount(2)
        await expect(menuRow(page, server.url).locator('svg')).toHaveCount(1)
        await menuRow(page, server.url).click()

        await expectSignedInAs(page, TEST_USER_EMAIL)
        // the address is the subject: the name of the server that the user came from does not stay in it
        await expect(page).not.toHaveURL(/from-server/)
        expect(new URL(page.url()).host).toBe(hostOf(server.url))
        await openUserMenu(page)
        await expect(menuRow(page, server.url).locator('svg')).toHaveCount(2)
        await expect(menuRow(page, other).locator('svg')).toHaveCount(1)
    })

    test('a server leaves the list after a question', async ({
        page,
        server,
        startSecondServer,
    }) => {
        const other = await startOther(startSecondServer)
        await login(page)
        await addServer(page, other)
        await openUserMenu(page)
        await menuRow(page, server.url).click()
        await expectSignedInAs(page, TEST_USER_EMAIL)

        await openUserMenu(page)
        await page.getByRole('menuitem', { name: 'Remove server' }).click()
        // Only the other server: nobody can remove the one that the page is on
        const choices = page.getByRole('menu').last().getByRole('menuitem')
        await expect(choices).toHaveText([hostOf(other)])
        await choices.click()
        await expect(page.getByTestId('confirm-dialog-body')).toContainText(
            `This removes ${hostOf(other)} from your list in this browser.`
        )
        await page.getByRole('button', { name: 'Remove', exact: true }).click()
        await expect(page.getByTestId('confirm-dialog-body')).toHaveCount(0)

        await openUserMenu(page)
        await expect(page.getByRole('menu').getByText('Servers', { exact: true })).toHaveCount(0)
    })
})

test.describe('in the More drawer of a phone', () => {
    test.use({ viewport: PHONE })

    test('the current server has its row, and the user can add one and sign out', async ({
        page,
        server,
    }) => {
        await login(page)
        await openUserMenu(page)
        await expect(page.getByTestId('drawer-servers-label')).toBeVisible()
        await expect(drawerRow(page, server.url)).toHaveAccessibleName(
            `${hostOf(server.url)} (current server)`
        )
        await expect(page.getByTestId('drawer-add-server')).toBeVisible()

        // The drawer has a maximum height, and the last row was cut off in the old app
        const signOut = page.getByText('Sign out', { exact: true })
        await signOut.scrollIntoViewIfNeeded()
        await expect(signOut).toBeInViewport({ ratio: 1 })
    })

    test('a row opens the other server, which kept its user', async ({
        page,
        server,
        startSecondServer,
    }) => {
        const other = await startOther(startSecondServer)
        await login(page)
        await addServer(page, other)

        await openUserMenu(page)
        await expect(drawerRow(page, other)).toHaveAccessibleName(
            `${hostOf(other)} (current server)`
        )
        await expect(drawerRow(page, server.url)).toHaveAccessibleName(
            `Switch to ${hostOf(server.url)}`
        )
        // A browser does not keep the user signed in as the native app does, so it must not promise that
        const drawer = page.getByTestId('more-drawer')
        await expect(drawer).toContainText('Opens that server in this tab.')
        await expect(drawer).not.toContainText(/sign you out of the others/i)

        await drawerRow(page, server.url).click()
        await expectSignedInAs(page, TEST_USER_EMAIL)
        expect(new URL(page.url()).host).toBe(hostOf(server.url))
    })
})
