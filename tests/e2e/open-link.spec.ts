// The page of the server that each link of a mail opens (`auth.app` in package.json). The links into the app need a
// device, so this checks only their text, and `accept-link-token.native.test.ts` checks what the app does with them.
import type { Page } from '@playwright/test'
import { acceptInvite, inviteAsOwner, resetLinkAsOwner } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { appShell } from './helpers'

// `test-server` has this public URL, without the port of the worker
const PUBLIC_URL = 'http://127.0.0.1'

/** Sends a page of the public URL to the server of the worker, as the real public URL does. */
async function servePublicUrl(page: Page, server: TestServer): Promise<void> {
    await page.route(
        url => url.origin === PUBLIC_URL,
        route => {
            const { pathname } = new URL(route.request().url())
            return route.fulfill({ status: 302, headers: { location: `${server.url}${pathname}` } })
        }
    )
}

const appLink = (page: Page) => page.getByRole('link', { name: 'Open in the app' })
const webLink = (page: Page) => page.getByRole('link', { name: 'Continue in the browser' })
const linkOfApp = (name: string, token: string) =>
    `tinycld://a/${name}?server=${encodeURIComponent(PUBLIC_URL)}#token=${token}`

test('an invite link opens the app, or goes on in the browser', async ({ page, server }) => {
    const { email, token, openPath } = await inviteAsOwner(server, 'member')
    await servePublicUrl(page, server)
    await page.goto(openPath)
    await expect(appLink(page)).toHaveAttribute('href', linkOfApp('invite', token))
    await webLink(page).click()
    await expect(page.getByTestId('invite-account')).toHaveText(email)
    await acceptInvite(page)
    await expect(appShell(page)).toBeVisible()
})

test('a reset link opens the app, or goes on in the browser', async ({ page, server }) => {
    const { openPath } = await resetLinkAsOwner(server)
    const token = openPath.split('#token=')[1]
    await servePublicUrl(page, server)
    await page.goto(openPath)
    await expect(appLink(page)).toHaveAttribute('href', linkOfApp('reset', token))
    await webLink(page).click()
    await expect(page.getByText('Choose a new password', { exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
})

test('the setup link opens the app, or goes on in the browser', async ({ page, server }) => {
    await servePublicUrl(page, server)
    await page.goto('/api/auth/open/setup#token=fb_setup_abc')
    await expect(appLink(page)).toHaveAttribute('href', linkOfApp('setup', 'fb_setup_abc'))
    await expect(webLink(page)).toHaveAttribute('href', `${PUBLIC_URL}/a/setup#token=fb_setup_abc`)
})

test('the page for a link that the app cannot use leads back to the start', async ({ page }) => {
    await page.goto('/a/unsupported-link')
    await expect(page.getByTestId('link-error')).toContainText('it still works')
    await page.getByTestId('link-error-close').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
})
