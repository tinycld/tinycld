import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Page } from '@playwright/test'
import { NEW_PASSWORD } from './harness/accounts'
import { test as base, expect } from './harness/test'
import { clearSession, loginAs, signInWith } from './helpers'
import { CORE_STEP_IDS, expectSetupStep, setupStep } from './setup-helpers'

const WORKSPACE = CORE_STEP_IDS.workspace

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
    // Not `startServer`: the token of its server is for its own calls, and this state needs no other server call
    firstRun: async ({ seedEnv }, use) => {
        const binary = process.env.FERROBASE_BIN ?? 'ferrobase'
        // The global setup always gives it
        const prebuilt = process.env.TINYCLD_E2E_BUILD ?? ''
        const args = ['test-server', '--app', '.', '--prebuilt', prebuilt, '--env', seedEnv]
        const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'] })
        const ended = new Promise(resolve => child.once('close', resolve))
        try {
            // The ready line has both. The log goes to stderr, which must not fill
            child.stderr.resume()
            const ready = JSON.parse(await firstMatch(child.stdout, /^(\{"event":"ready".*)$/))
            const { url, setupToken: token } = ready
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

// full load: the server of this test is another one, and each `goto` is an address that a person opens: the setup link,
// then typed addresses
test('the first owner is made with the setup token', async ({ page, firstRun }) => {
    const { url, token } = firstRun
    await page.goto(`${url}/a/setup#token=${token}`)
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
    await expect(page.getByText(`Create the owner of ${new URL(url).host}`)).toBeVisible()

    // A failure that is not of the token must not ask for one
    await page.route('**/api/auth/setup', route => route.abort())
    await fillOwner(page)
    await expect(page.getByTestId('setup-error')).toContainText('The server did not answer')
    await expect(page.getByTestId('setup-token')).toHaveCount(0)
    await page.unroute('**/api/auth/setup')
    await page.getByTestId('setup-submit').click()
    await expectSetupStep(page, WORKSPACE)
    // Only the start page opens the steps, so a link still opens its page
    await page.goto(`${url}/a/settings`)
    await expect(page.getByTestId('shell-user')).toHaveText(OWNER)

    // The server has an owner now, so nobody can take it.
    // raw write: no screen can send this, so it goes directly to the route. The server refuses it and writes nothing
    const again = await page.request.post(`${url}/api/auth/setup`, {
        data: {
            token,
            id: '01HZZZZZZZZZZZZZZZZZZZZZZZ',
            name: 'Second Owner',
            email: 'second@example.com',
            password: NEW_PASSWORD,
        },
    })
    expect(again.status()).toBe(404)
    await page.goto(`${url}/a/setup`)
    await expectSetupStep(page, WORKSPACE)
    await clearSession(page)
    await loginAs(page, OWNER, NEW_PASSWORD, { startAt: url, landed: setupStep(page, WORKSPACE) })
})

// full load: the setup link, in two browsers
test('a setup form that is too late leads to the sign-in', async ({ page, firstRun, browser }) => {
    const { url, token } = firstRun
    const late = await browser.newPage()
    await late.goto(`${url}/a/setup#token=${token}`)
    await expect(late.getByTestId('first-owner')).toBeVisible()
    await page.goto(`${url}/a/setup#token=${token}`)
    await fillOwner(page)
    await expectSetupStep(page, WORKSPACE)

    await fillOwner(late)
    await expect(late.getByTestId('sign-in-notice')).toContainText('has an owner already')
    await signInWith(late, OWNER, NEW_PASSWORD)
    await expectSetupStep(late, WORKSPACE)
    await late.close()
})

// full load: the first load of another server
test('a server with no owner asks for the setup token', async ({ page, firstRun }) => {
    const { url, token } = firstRun
    await page.goto(url)
    await page.getByTestId('setup-token').fill('wrong-token')
    await fillOwner(page)
    await expect(page.getByText('This setup token is not correct', { exact: false })).toBeVisible()

    await page.getByTestId('setup-token').fill(token)
    await page.getByTestId('setup-submit').click()
    await expectSetupStep(page, WORKSPACE)
})
