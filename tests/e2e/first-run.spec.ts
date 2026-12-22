import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Page } from '@playwright/test'
import { NEW_PASSWORD } from './harness/accounts'
import { test as base, expect } from './harness/test'
import { appShell, clearSession, loginAs } from './helpers'

interface FirstRun {
    url: string
    token: string
}

/** The first match of `pattern` in the lines of `stream`. It keeps reading, so the child never waits for a full pipe. */
function firstMatch(stream: NodeJS.ReadableStream, pattern: RegExp): Promise<string> {
    return new Promise((resolve, reject) => {
        const lines = createInterface({ input: stream })
        lines.on('line', line => {
            const [, found] = pattern.exec(line) ?? []
            if (found) resolve(found)
        })
        lines.on('close', () => reject(new Error(`the server ended with no line for ${pattern}`)))
    })
}

const test = base.extend<{ firstRun: FirstRun }>({
    // Not `startServer`: it does not give the stderr of the server, and only that has the setup token
    firstRun: async ({ seedEnv }, use) => {
        const binary = process.env.FERROBASE_BIN ?? 'ferrobase'
        const args = ['test-server', '--app', '.', '--prebuilt', '../build', '--env', seedEnv]
        const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'] })
        const ended = new Promise(resolve => child.once('close', resolve))
        try {
            const [url, token] = await Promise.all([
                firstMatch(child.stdout, /"url":"([^"]+)"/),
                firstMatch(child.stderr, /\/a\/setup#token=(\S+)/),
            ])
            await use({ url, token })
        } finally {
            child.stdin.end()
            await ended
        }
    },
})

test.use({ seedEnv: 'firstrun' })

const OWNER = 'first@example.com'

async function fillOwner(page: Page) {
    await page.getByTestId('name').fill('First Owner')
    await page.getByTestId('email').fill(OWNER)
    await page.getByTestId('password').fill(NEW_PASSWORD)
    await page.getByTestId('confirmPassword').fill(NEW_PASSWORD)
    await page.getByTestId('setup-submit').click()
}

test('the first owner is made with the setup token', async ({ page, firstRun }) => {
    const { url, token } = firstRun
    await page.goto(`${url}/a/setup#token=${token}`)
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
    await expect(page.getByTestId('setup-token')).toHaveCount(0)
    await fillOwner(page)
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByTestId('shell-user')).toHaveText(OWNER)

    // The server has an owner now, so nobody can take it
    await page.goto(`${url}/a/setup`)
    await expect(appShell(page)).toBeVisible()
    await clearSession(page)
    await loginAs(page, OWNER, NEW_PASSWORD, { startAt: url })
})

test('a server with no owner asks for the setup token', async ({ page, firstRun }) => {
    const { url, token } = firstRun
    await page.goto(url)
    await page.getByTestId('setup-token').fill('wrong-token')
    await fillOwner(page)
    await expect(page.getByText('This setup token is not correct', { exact: false })).toBeVisible()

    await page.getByTestId('setup-token').fill(token)
    await page.getByTestId('setup-submit').click()
    await expect(appShell(page)).toBeVisible()
})
