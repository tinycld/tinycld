// The list of the sessions of the own account. `change-password.spec.ts` has the sessions that a new password ends.
import type { Page } from '@playwright/test'
import { impersonate, signInElsewhere } from './harness/accounts'
import { reactStatesWith } from './harness/readable'
import { expect, test } from './harness/test'
import { loginAs, openAccountSecurity, PHONE } from './helpers'

const CHROME_ON_WINDOWS =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

const ADDRESS = '203.0.113.9'

const devices = (page: Page) => page.getByTestId('session-row')

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`a sign-out of another device ends its session, at ${viewport.width} px`, async ({
        page,
        browser,
        baseURL,
        newMember,
    }) => {
        const { email, password } = await newMember()
        await page.setViewportSize(viewport)
        await loginAs(page, email, password)
        const other = await browser.newContext({ baseURL, userAgent: CHROME_ON_WINDOWS })
        const otherPage = await other.newPage()
        await loginAs(otherPage, email, password)

        // Another address than the one of the page itself, which the app does keep
        await page.route('**/api/auth/sessions', async route => {
            const response = await route.fetch()
            const { sessions } = await response.json()
            await route.fulfill({
                json: { sessions: sessions.map((row: object) => ({ ...row, ip: ADDRESS })) },
            })
        })
        await openAccountSecurity(page)
        // `newMember` accepts its invite in Node, which leaves a session with no browser
        const windows = devices(page).filter({ hasText: 'Chrome on Windows' })
        const own = devices(page).filter({ hasText: 'This device' })
        await expect(windows).toHaveCount(1)
        await expect(own).toHaveCount(1)
        // The own session ends with "Sign out" of the menu
        await expect(own.getByRole('button')).toHaveCount(0)
        expect(await reactStatesWith(page, ADDRESS)).toBe(0)

        await windows.getByRole('button', { name: 'Sign out Chrome on Windows' }).click()
        await expect(windows).toHaveCount(0)
        await expect(own).toHaveCount(1)
        // With no reload
        await expect(otherPage.getByTestId('identifier')).toBeVisible()
        await other.close()
    })
}

test('a session that ended meanwhile leaves the list', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openAccountSecurity(page)
    const other = devices(page).filter({ hasNotText: 'This device' })
    await expect(other).toHaveCount(1)
    await page.route('**/api/auth/sessions/*', async route => {
        await route.fetch()
        await route.fulfill({
            status: 404,
            json: { error: { code: 'not_found', message: 'text of the server' } },
        })
    })
    await other.getByRole('button').click()
    await expect(other).toHaveCount(0)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
})

test('two devices sign out at the same time, and each one shows its own state', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await signInElsewhere(server, member)
    await loginAs(page, member.email, member.password)
    await openAccountSecurity(page)
    const others = devices(page).filter({ hasNotText: 'This device' })
    await expect(others).toHaveCount(2)
    let answer = () => {}
    const isAnswered = new Promise<void>(resolve => {
        answer = resolve
    })
    await page.route('**/api/auth/sessions/*', async route => {
        await isAnswered
        await route.continue()
    })
    await others.nth(0).getByRole('button').click()
    await expect(others.nth(0).getByRole('button')).toHaveText('Signing out…')
    await expect(others.nth(1).getByRole('button')).toHaveText('Sign out')
    await others.nth(1).getByRole('button').click()
    await expect(others.nth(1).getByRole('button')).toHaveText('Signing out…')
    answer()
    await expect(others).toHaveCount(0)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
})

test('a session of the person who manages the server has a name that says so', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await impersonate(server, member.id)
    await loginAs(page, member.email, member.password)
    await openAccountSecurity(page)
    const administrator = devices(page).filter({ hasText: 'An administrator, as you' })
    await administrator.getByRole('button', { name: 'Sign out An administrator, as you' }).click()
    await expect(administrator).toHaveCount(0)
})

test('a list that does not load says so, and loads after another try', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    let isRefused = true
    await page.route('**/api/auth/sessions', route =>
        isRefused
            ? route.fulfill({
                  status: 500,
                  json: { error: { code: 'internal', message: 'text of the server' } },
              })
            : route.continue()
    )
    await openAccountSecurity(page)
    const failure = page.getByTestId('sessions-failure')
    await expect(failure).toBeVisible()
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(devices(page).filter({ hasText: 'This device' })).toHaveCount(1)
    await expect(failure).toHaveCount(0)
})
