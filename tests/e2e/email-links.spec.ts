// The pages of the two mail links about an email: "verify" and "change". A token that the server takes waits for G27: it
// is only in the mail, which no spec can read. So the page gets the answer 204 of such a token from the spec, and these
// tests do not show that the server changes the row. The refusals are of the real server.
import type { Page } from '@playwright/test'
import { renameElsewhere } from './harness/accounts'
import { readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { expectSignedInAs, login, loginAs, TEST_USER_EMAIL, TEST_USER_NAME } from './helpers'

const INVALID_LINK = 'This link is no longer valid'
const SIGNED_IN = `You are signed in as ${TEST_USER_NAME}. This link can be for another account.`

const PAGES = [
    {
        path: '/a/verify-email',
        request: '**/api/auth/email/verify/confirm',
        token: 'fb_verify_unknown',
        action: 'Confirm this email',
        done: 'Your email is confirmed',
        help: 'Open Settings, then Profile, and select "Send a verification mail".',
    },
    {
        path: '/a/confirm-email',
        request: '**/api/auth/email/change/confirm',
        token: 'fb_email_unknown',
        action: 'Use the new email',
        done: 'Your email is changed',
        help: 'Open Settings, then Profile, and select "Change email".',
    },
]

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// The session gets the new name or email only with its next token, up to 10 minutes later
// full load: the address is the link of a mail
test('the page names the signed-in user as their row has it now', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    const { path, request, token, action } = PAGES[0]
    await loginAs(page, member.email, member.password)
    await page.route(request, route => route.fulfill({ status: 204 }))
    await page.goto(`${path}#token=${token}`)
    await expect(page.getByTestId('link-signed-in')).toContainText('as New User.')
    await renameElsewhere(server, member, 'Other Name')
    await expect(page.getByTestId('link-signed-in')).toContainText('as Other Name.')
    await button(page, action).click()
    await expect(button(page, 'Continue as Other Name')).toBeVisible()
})

for (const { path, request, token, action, done, help } of PAGES) {
    // full load: each test opens the address of a link of a mail
    test.describe(path, () => {
        test('it sends nothing before the button, and says what to do about an old link', async ({
            page,
        }) => {
            const lines = recordPage(page)
            const sent: string[] = []
            page.on('request', sending => {
                if (sending.url().includes('/api/auth/email/')) sent.push(sending.url())
            })
            await page.goto(`${path}#token=${token}`)
            await expect(button(page, action)).toBeVisible()
            await expect(page.getByTestId('link-signed-in')).toHaveCount(0)
            await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
            expect(sent).toEqual([])

            await button(page, action).click()
            await expect(page.getByText(INVALID_LINK)).toBeVisible()
            await expect(page.getByText(help)).toBeVisible()
            expect(sent).toHaveLength(1)
            expect(JSON.stringify([await readableStores(page), lines])).not.toContain(token)

            await button(page, 'Go to sign in').click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })

        test('it works with nobody signed in', async ({ page }) => {
            await page.route(request, route => route.fulfill({ status: 204 }))
            await page.goto(`${path}#token=${token}`)
            await button(page, action).click()
            await expect(page.getByText(done, { exact: true })).toBeVisible()
            await button(page, 'Go to sign in').click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })

        test('it says who is signed in, and signs nobody out', async ({ page }) => {
            await login(page)
            await page.route(request, route => route.fulfill({ status: 204 }))
            await page.goto(`${path}#token=${token}`)
            await expect(page.getByTestId('link-signed-in')).toHaveText(SIGNED_IN)
            await button(page, action).click()
            await expect(page.getByText(done, { exact: true })).toBeVisible()
            await button(page, `Continue as ${TEST_USER_NAME}`).click()
            await expectSignedInAs(page, TEST_USER_EMAIL)
        })

        test('a server that does not answer leaves the link open', async ({ page }) => {
            await page.route(request, route => route.abort())
            await page.goto(`${path}#token=${token}`)
            await button(page, action).click()
            await expect(page.getByTestId('email-link-error')).toContainText(
                'The server did not answer.'
            )
            await page.unroute(request)
            await button(page, action).click()
            await expect(page.getByText(INVALID_LINK)).toBeVisible()
        })

        test('it opens no form without a token', async ({ page }) => {
            await page.goto(path)
            await expect(page.getByText(INVALID_LINK)).toBeVisible()
            await expect(button(page, action)).toHaveCount(0)
        })
    })
}
