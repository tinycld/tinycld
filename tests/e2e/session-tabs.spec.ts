import { OWNER as EMAIL, signIn } from './harness/sign-in'
import { expect, test } from './harness/test'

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
