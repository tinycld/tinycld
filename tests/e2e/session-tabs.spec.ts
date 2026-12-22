import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'

const EMAIL = 'user@tinycld.org'

/**
 * Signs in with the route and writes what the client stores after a sign-in. There is no sign-in form yet: the spec of
 * the form must do this step through the form.
 */
async function signIn(page: Page, serverUrl: string) {
    const hash = createHash('sha256').update(serverUrl).digest('hex').slice(0, 16)
    await page.evaluate(
        async ({ hash, email }) => {
            const answer = await fetch('/api/auth/sign-in', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: email, password: 'TestUser1234!' }),
            })
            const { user } = await answer.json()
            localStorage.removeItem(`ferrobase.signedOut.${hash}`)
            localStorage.setItem(`ferrobase.user.${hash}`, user.id)
        },
        { hash, email: EMAIL }
    )
}

test('a sign-out and a sign-in in one tab reach the other tab with no reload', async ({
    context,
    server,
}) => {
    const first = await context.newPage()
    await first.goto('/')
    await expect(first.getByTestId('shell-user')).toHaveText('Signed out')
    await signIn(first, server.url)
    await first.reload()
    await expect(first.getByTestId('shell-user')).toHaveText(EMAIL)

    const second = await context.newPage()
    await second.goto('/')
    await expect(second.getByTestId('shell-user')).toHaveText(EMAIL)
    let loads = 0
    second.on('load', () => {
        loads += 1
    })

    await first.getByRole('button', { name: 'Sign out' }).click()
    await expect(first.getByTestId('shell-user')).toHaveText('Signed out')
    await expect(second.getByTestId('shell-user')).toHaveText('Signed out')

    await signIn(first, server.url)
    await expect(second.getByTestId('shell-user')).toHaveText(EMAIL)
    expect(loads).toBe(0)
})

test('two tabs do not lose the servers of each other', async ({ context }) => {
    const first = await context.newPage()
    const second = await context.newPage()
    await first.goto('/')
    await second.goto('/')
    await first.evaluate(() => {
        const servers = [{ origin: 'https://other.example.com' }]
        const text = JSON.stringify({ state: { servers, active: null }, version: 0 })
        localStorage.setItem('tinycld_servers', text)
    })
    await expect(second.getByRole('button', { name: 'other.example.com' })).toBeVisible()
})
