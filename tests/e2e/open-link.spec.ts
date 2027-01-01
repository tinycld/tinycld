// The page of the server that each link of a mail opens (`auth.app` in package.json). The links into the app need a
// device, so this checks only their text, and `accept-link-token.native.test.ts` checks what the app does with them.
import type { Page } from '@playwright/test'
import { acceptInvite, inviteAsOwner, resetLinkAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import { appShell } from './helpers'

const appLink = (page: Page) => page.getByRole('link', { name: 'Open in the app' })
const webLink = (page: Page) => page.getByRole('link', { name: 'Continue in the browser' })
// The public URL of a test server is its own address
const linkOfApp = (server: string, name: string, token: string) =>
    `tinycld://a/${name}?server=${encodeURIComponent(server)}#token=${token}`

// full load: the page of the server that a link of a mail opens
test('an invite link opens the app, or goes on in the browser', async ({ page, server }) => {
    const { email, token, openPath } = await inviteAsOwner(server, 'member')
    await page.goto(openPath)
    await expect(appLink(page)).toHaveAttribute('href', linkOfApp(server.url, 'invite', token))
    await webLink(page).click()
    await expect(page.getByTestId('invite-account')).toHaveText(email)
    await acceptInvite(page)
    await expect(appShell(page)).toBeVisible()
})

// full load: the page of the server that a link of a mail opens
test('a reset link opens the app, or goes on in the browser', async ({ page, server }) => {
    const { openPath } = await resetLinkAsOwner(server)
    const token = openPath.split('#token=')[1]
    await page.goto(openPath)
    await expect(appLink(page)).toHaveAttribute('href', linkOfApp(server.url, 'reset', token))
    await webLink(page).click()
    await expect(page.getByText('Choose a new password', { exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
})

// full load: the page of the server that a link of a mail opens
for (const [name, path, token] of [
    ['setup', '/a/setup', 'fb_setup_abc'],
    ['verify', '/a/verify-email', 'fb_verify_abc'],
    ['email-change', '/a/confirm-email', 'fb_email_abc'],
]) {
    test(`the link "${name}" opens the app, or goes on in the browser`, async ({
        page,
        server,
    }) => {
        await page.goto(`/api/auth/open/${name}#token=${token}`)
        await expect(appLink(page)).toHaveAttribute('href', linkOfApp(server.url, name, token))
        await expect(webLink(page)).toHaveAttribute('href', `${server.url}${path}#token=${token}`)
    })
}
