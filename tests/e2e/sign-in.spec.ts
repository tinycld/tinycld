import { loseAnswerOf } from './changed-answers'
import { newMemberOf, requireMfa, usernameOf, userWithTotp } from './harness/accounts'
import { readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import {
    appShell,
    clearSession,
    expectSignedInAs,
    login,
    openAccountSecurity,
    signInWith,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
    TEST_USER_USERNAME,
} from './helpers'

const PHONE = { width: 390, height: 844 }

test('a wrong password shows one message and keeps the email', async ({ page }) => {
    await page.goto('/')
    await signInWith(page, 'user@tinycld.org', 'Wrong1234567!')
    await expect(page.getByTestId('sign-in-error')).toContainText('Failed to authenticate')
    await expect(page.getByTestId('sign-in-error')).toHaveCount(1)
    await expect(page.getByTestId('identifier')).toHaveValue('user@tinycld.org')

    // The form works again after the refusal
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
})

test('the spinner of the sign-in button has the color of its text', async ({ page }) => {
    const held = Promise.withResolvers<void>()
    await page.route('**/api/auth/sign-in', async route => {
        await held.promise
        await route.continue()
    })
    await page.goto('/')
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    const button = page.getByTestId('login-submit')
    const text = await button
        .getByText('Sign in', { exact: true })
        .evaluate(element => getComputedStyle(element).color)
    await expect(button.getByRole('progressbar').locator('circle').first()).toHaveCSS(
        'stroke',
        text
    )
    held.resolve()
    await expect(appShell(page)).toBeVisible()
})

test('an empty form names the fields and sends nothing', async ({ page }) => {
    const requests: string[] = []
    page.on('request', request => {
        if (request.url().endsWith('/api/auth/sign-in')) requests.push(request.url())
    })
    await page.goto('/')
    await page.getByTestId('login-submit').click()
    await expect(page.getByText('Enter your email', { exact: true })).toBeVisible()
    await expect(page.getByText('Enter your password', { exact: true })).toBeVisible()
    expect(requests).toEqual([])
})

test('a username does not sign in yet (G9)', async ({ page, server }) => {
    // The username is of this user, and the password is correct
    expect(await usernameOf(server, TEST_USER_EMAIL)).toBe(TEST_USER_USERNAME)
    await login(page)
    await clearSession(page)

    await page.goto('/')
    const answered = page.waitForResponse('**/api/auth/sign-in')
    await signInWith(page, TEST_USER_USERNAME, TEST_USER_PASSWORD)
    // G9: the client of Ferrobase signs in with an email only, and a username gets the answer of a wrong password. The
    // check of the 401 goes red when the gap closes: then expect the app shell here in place of these two lines.
    expect((await answered).status()).toBe(401)
    await expect(page.getByTestId('sign-in-error')).toBeVisible()
})

test('each form that takes an account names the server', async ({ page, server }) => {
    const { host } = new URL(server.url)
    await page.goto('/')
    await expect(page.getByTestId('server-host')).toHaveText(host)
    await page.getByTestId('forgot-password-link').click()
    await expect(page.getByText(`your account on ${host}`)).toBeVisible()
})

test('the sign-in names the organization, and offers no new account', async ({ page }) => {
    await page.goto('/')
    const org = page.getByTestId('sign-in-org')
    await expect(org.getByTestId('org-logo')).toHaveText('TO')
    await expect(org.getByText('Test Organization', { exact: true })).toBeVisible()
    // The text tells the name, so a screen reader must not hear it a second time
    await expect(org.getByRole('img')).toHaveCount(0)
    await expect(page).toHaveTitle('TinyCld: Test Organization — Sign in')
    await expect(page.getByText("Don't have an account?")).toHaveCount(0)
    await expect(page.getByText('Create one')).toHaveCount(0)
})

test('the session survives a reload', async ({ page }) => {
    await login(page)
    await page.reload()
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByTestId('identifier')).toHaveCount(0)
})

test('a script of the page can read no token and no password', async ({ page }) => {
    const lines = recordPage(page)
    const answered = page.waitForResponse('**/api/auth/sign-in')
    await login(page)
    const { accessToken } = await (await answered).json()
    expect(accessToken).toBeTruthy()

    const { cookie, local, session } = await readableStores(page)
    expect(cookie).toBe('')
    // One keeps how far the user scrolled each page, by its address, and nothing else is there
    expect(session.filter(([key]) => key !== 'one-sr')).toEqual([])
    // Ferrobase keeps the id of the last user, which is no secret, and nothing else
    const kept = local.map(([key]) => key).filter(key => key.startsWith('ferrobase.'))
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatch(/^ferrobase\.user\.[0-9a-f]{16}$/)

    const cookies = await page.context().cookies()
    expect(cookies.length).toBeGreaterThan(0)
    expect(cookies.filter(({ httpOnly }) => !httpOnly)).toEqual([])
    const secrets = [accessToken, TEST_USER_PASSWORD, ...cookies.map(({ value }) => value)]
    const readable = JSON.stringify([local, session, lines])
    for (const secret of secrets) expect(readable).not.toContain(secret)
})

test('a sign-in in one tab opens the app in the other tab', async ({ context }) => {
    const first = await context.newPage()
    const second = await context.newPage()
    await first.goto('/')
    await second.goto('/')
    await expect(second.getByTestId('identifier')).toBeVisible()
    let loads = 0
    second.on('load', () => {
        loads += 1
    })

    await signInWith(first, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(first)).toBeVisible()
    await expect(appShell(second)).toBeVisible()
    await expectSignedInAs(second, TEST_USER_EMAIL)
    expect(loads).toBe(0)
})

test('a user with a second factor gets the code step', async ({ page, server }) => {
    const { email, password, secret } = await userWithTotp(server)
    await page.goto('/')
    await signInWith(page, email, password)
    await expect(page.getByTestId('mfa-step')).toBeVisible()
    await expect(page.getByTestId('identifier')).toHaveCount(0)

    // The sixth digit sends the code
    await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
    await expect(appShell(page)).toBeVisible()
})

test('a wrong code shows a message, and a recovery code signs in', async ({ page, server }) => {
    const { email, password, recoveryCodes } = await userWithTotp(server)
    await page.goto('/')
    await signInWith(page, email, password)
    await page.getByTestId('mfa-code').fill('000000')
    await expect(page.getByTestId('mfa-error')).toContainText('That code is not correct')

    await page.getByTestId('mfa-switch').click()
    await page.getByTestId('mfa-recovery-code').fill(recoveryCodes[0])
    await page.getByTestId('mfa-recovery-submit').click()
    await expect(appShell(page)).toBeVisible()
})

test('the code step leads back to the sign-in form', async ({ page, server }) => {
    const { email, password } = await userWithTotp(server)
    await page.goto('/')
    await signInWith(page, email, password)
    await page.getByTestId('mfa-back').click()
    await expect(page.getByTestId('login-password')).toHaveValue('')
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
})

test('a code that comes too late leads to the sign-in form, which tells the reason', async ({
    page,
    server,
}) => {
    const { email, password, secret } = await userWithTotp(server)
    await page.goto('/')
    await signInWith(page, email, password)
    await expect(page.getByTestId('mfa-step')).toBeVisible()
    // The server forgets the step after some minutes. For the server, a step that it never had is the same.
    await page.route('**/api/auth/mfa/verify', route =>
        route.continue({ postData: { ...route.request().postDataJSON(), pending: 'forgotten' } })
    )
    await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
    await expect(page.getByTestId('sign-in-notice')).toContainText('The sign-in took too long')

    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
})

for (const { way, press } of [
    { way: 'the code again', press: 'totp-confirm' },
    { way: '“Back to sign in”', press: 'enroll-back' },
]) {
    test(`a required setup whose answer is lost, then ${way}: the form tells how to get the recovery codes`, async ({
        page,
        startSecondServer,
    }) => {
        // A server of its own: the setting is for each user of the server
        const server = await startSecondServer()
        const { email, password } = await newMemberOf(server)
        await requireMfa(server)
        // full load: the first load of a second server
        await page.goto(server.url)
        await signInWith(page, email, password)
        await page.getByTestId('enroll-totp').click()
        // The button goes away, and the focus goes to the heading of what comes in its place
        await expect(
            page.getByRole('heading', { name: 'Set up an authenticator app' })
        ).toBeFocused()
        const secret = (await page.getByTestId('totp-secret').innerText()).replace(/\s+/g, '')
        await loseAnswerOf(page, '/api/auth/mfa/enrol/confirm')
        await page.getByTestId('totp-confirm-code').fill(totpCode(secret))
        await page.getByTestId('totp-confirm').click()
        await expect(page.getByTestId('totp-error')).toContainText('did not answer')

        await page.unroute('**/api/auth/mfa/enrol/confirm')
        await page.getByTestId(press).click()
        const notice = page.getByTestId('sign-in-notice')
        await expect(notice).toContainText('Two-step verification may be on already')
        await expect(notice).toContainText('New recovery codes')
        await expect(notice).not.toContainText('took too long')

        // The page does what the text says
        await signInWith(page, email, password)
        await expect(page.getByTestId('mfa-step')).toBeVisible()
        await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
        await expect(appShell(page)).toBeVisible()
        await openAccountSecurity(page)
        await page.getByTestId('totp-regenerate').click()
        await page.getByTestId('totp-regenerate-confirm').click()
        await expect(page.getByTestId('recovery-codes')).toBeVisible()
    })
}

test('a browser store that fails leaves the form open', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await page.addInitScript(() => {
        const read = Storage.prototype.getItem
        Storage.prototype.getItem = function (key) {
            if (key.startsWith('ferrobase.')) throw new Error('the store is damaged')
            return read.call(this, key)
        }
    })
    await page.goto('/')
    await signInWith(page, email, password)
    await expect(appShell(page)).toBeVisible()
})

test('with no answer from the server the user can choose another one, and the app goes on by itself', async ({
    page,
}) => {
    await login(page)
    const queryErrors: string[] = []
    page.on('console', message => {
        if (message.text().includes('query.error')) queryErrors.push(message.text())
    })
    await page.route('**/api/auth/refresh', route => route.abort())
    const setupCheck = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/auth/config'))
    await page.route('**/api/auth/config', route => route.abort())
    await page.reload()
    await setupCheck
    await expect(page.getByTestId('server-unreachable')).toBeVisible()
    await expect(page.getByTestId('identifier')).toHaveCount(0)
    // No network is no defect: the screen shows it
    expect(queryErrors).toEqual([])

    await page.getByTestId('change-server').click()
    await expect(page.getByTestId('server-address')).toBeVisible()
    await page.getByTestId('connect-back').click()
    await expect(page.getByTestId('server-unreachable')).toBeVisible()

    // Before the route goes, so that the first answer is not missed
    const answered = page.waitForResponse('**/api/auth/refresh')
    await page.unroute('**/api/auth/refresh')
    // The app asks again after 1, 2, 4 and 8 s, and then each 15 s: the answer says when it did
    await answered
    await expect(appShell(page)).toBeVisible()
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the form fits, refuses a wrong password and signs in', async ({ page, newMember }) => {
        const { email, password } = await newMember()
        await page.goto('/')
        await signInWith(page, email, 'Wrong1234567!')
        await expect(page.getByTestId('sign-in-error')).toContainText('Failed to authenticate')
        await expect(page.getByTestId('login-submit')).toBeInViewport({ ratio: 1 })
        await expect(page.getByTestId('change-server')).toBeInViewport({ ratio: 1 })
        const surplus = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth
        )
        expect(surplus).toBeLessThanOrEqual(0)

        await signInWith(page, email, password)
        await expect(appShell(page)).toBeVisible()
    })
})
