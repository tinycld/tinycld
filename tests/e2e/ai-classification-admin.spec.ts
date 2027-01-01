// Settings → AI classification. The provider is an outside service, so no test makes a request to it: the server of the
// specs has no key. "Verify connection" with a key, and what starts and ends a pause, is covered by
// `packages/core/server/classifier/classifier.test.ts`. The tests of a pause here give the answers of the two functions in
// place of the server, so they cover only the screen. The editor for the labels has no screen in core.
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { newMemberOf } from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { expect, type TestServer, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    TEST_USER_PASSWORD,
} from './helpers'
import { SETTINGS_ROUTE } from './operator-writes'

const ITEM = 'AI classification'

const budget = (page: Page) => page.getByTestId('classifier-budget')
const fullThreshold = (page: Page) => page.getByTestId('classifier-full-threshold')
const autoAction = (page: Page) => page.getByTestId('classifier-auto-action-threshold')
const save = (page: Page) => page.getByTestId('classifier-save')
const verify = (page: Page) => page.getByTestId('classifier-verify')
const status = (page: Page) => page.getByTestId('classifier-status')

/** The accepted writes that give a setting this value. */
const savesOf = (saves: string[], value: number) =>
    saves.filter(
        save => save.includes('"collection":"core/settings"') && save.includes(`"value":${value}}`)
    )

async function openAsAdmin(page: Page, server: TestServer): Promise<void> {
    const { email, password } = await newMemberOf(server, 'admin')
    await loginAs(page, email, password, { startAt: server.url })
    await openSettingsItem(page, ITEM)
}

test('the numbers save together and stay after a reload', async ({ page, startSecondServer }) => {
    const saves = watchSaves(page)
    const server = await startSecondServer()
    await login(page, { startAt: server.url })
    await openSettingsItem(page, ITEM)
    await expect(budget(page)).toHaveValue('5')
    await expect(fullThreshold(page)).toHaveValue('0.7')
    await expect(autoAction(page)).toHaveValue('0.9')
    await expect(save(page)).toBeDisabled()

    await budget(page).fill('12.5')
    await fullThreshold(page).fill('0.6')
    await autoAction(page).fill('0.95')
    await save(page).click()
    await expect(save(page)).toBeDisabled()
    const spend = page.getByTestId('classifier-month-spend')
    await expect(spend).toHaveText('$0.0000 of $12.50, 0 calls')

    // One write has the three numbers
    await expect.poll(() => savesOf(saves, 0.95)).toHaveLength(1)
    await page.reload()
    await expect(budget(page)).toHaveValue('12.5')
    await expect(fullThreshold(page)).toHaveValue('0.6')
    await expect(autoAction(page)).toHaveValue('0.95')

    // The rows exist now, so this save changes them
    await autoAction(page).fill('0.8')
    await autoAction(page).press('Enter')
    await expect(save(page)).toBeDisabled()
    await expect.poll(() => savesOf(saves, 0.8)).toHaveLength(1)
    await page.reload()
    await expect(autoAction(page)).toHaveValue('0.8')
    await expect(budget(page)).toHaveValue('12.5')
})

test('of two admins who change the numbers, each sees the change of the other', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    const context = await browser.newContext()
    const other = await context.newPage()
    await openAsAdmin(other, server)

    await budget(page).fill('7')
    await budget(other).fill('8.50')
    await fullThreshold(other).fill('0.6')
    await save(other).click()
    // The row gives the number back with no zero at its end, and that is no change of another person
    await expect(budget(other)).toHaveValue('8.5')
    await expect(save(other)).toBeDisabled()
    await expect(other.getByText('Another person changed this')).toHaveCount(0)

    await expect(page.getByText('Another person changed this to 8.5')).toBeVisible()
    await expect(budget(page)).toHaveValue('7')
    await expect(fullThreshold(page)).toHaveValue('0.6')
    await save(page).click()
    await expect(budget(other)).toHaveValue('7')
    await expect(fullThreshold(other)).toHaveValue('0.6')
    await context.close()
})

test('a budget of 0 says that no classification runs', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    await expect(page.getByTestId('classifier-budget-used')).toHaveCount(0)
    await budget(page).fill('0')
    await save(page).click()
    await expect(page.getByTestId('classifier-budget-used')).toBeVisible()
})

// The browser of the specs is in the US region. The unit test of the schema has a region with a decimal comma.
test('a comma is the sign for thousands of the region, and never the decimal point', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    await budget(page).fill('12,5')
    await save(page).click()
    await expect(page.getByText('Enter a number', { exact: true })).toBeVisible()
    await budget(page).fill('12.505')
    await expect(page.getByText('Use at most two decimals', { exact: true })).toBeVisible()
    await budget(page).fill('1,234')
    await save(page).click()
    await expect(save(page)).toBeDisabled()
    await expect(page.getByTestId('classifier-month-spend')).toContainText(/of \$1,?234\.00/)
    // At the end of the save, the field gets the text of the server. During a `fill`, that would put the two texts together
    await expect(budget(page)).toHaveValue('1234')
    // The same number is no change
    await budget(page).fill('1,234')
    await expect(save(page)).toBeDisabled()
})

test('a spend that did not load says so, and loads after another try', async ({ page }) => {
    let isRefused = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id, collection } = JSON.parse(String(message))
            if (!isRefused || t !== 'sub' || collection !== 'core/classifier_usage') {
                server.send(message)
                return
            }
            // In place of the server: no rule of it refuses this read to an owner
            socket.send(JSON.stringify({ t: 'error', id, code: 'forbidden', message: 'no' }))
        })
    })
    await login(page)
    await openSettingsItem(page, ITEM)
    const failure = page.getByTestId('classifier-usage-failure')
    await expect(failure).toContainText('This value did not load.')
    await expect(budget(page)).toHaveValue('5')
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('classifier-month-spend')).toContainText('of $5.00')
    await expect(failure).toHaveCount(0)
})

test('refuses numbers outside their limits', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, ITEM)
    await expect(autoAction(page)).toHaveValue('0.9')
    await autoAction(page).fill('0.4')
    await save(page).click()
    await expect(page.getByText('Use a value from 0.5 to 1', { exact: true })).toBeVisible()
    await fullThreshold(page).fill('1.1')
    await expect(page.getByText('Use a value from 0 to 1', { exact: true })).toBeVisible()
    await budget(page).fill('-1')
    await expect(page.getByText('The budget cannot be negative', { exact: true })).toBeVisible()
    await budget(page).fill('')
    await expect(page.getByText('Enter a value', { exact: true })).toBeVisible()
    await budget(page).fill('five')
    await expect(page.getByText('Enter a number', { exact: true })).toBeVisible()
    await page.reload()
    await expect(autoAction(page)).toHaveValue('0.9')
})

const command = (page: Page) => page.getByTestId('classifier-key-command')
const keyInput = (page: Page) => page.getByTestId('classifier-key-secret')
const keyState = (page: Page) => page.getByTestId('classifier-key-secret-state')
const saveKey = (page: Page) => page.getByTestId('classifier-key-save')

test('for an admin with no key it shows the command, and no input for one', async ({
    page,
    startSecondServer,
}) => {
    await openAsAdmin(page, await startSecondServer())
    await expect(status(page)).toContainText('No key is set')
    await expect(command(page)).toHaveText(
        'ferrobase config secret set pkg.core.classifierApiKey --value-stdin'
    )
    await expect(keyInput(page)).toHaveCount(0)
    await expect(verify(page)).toBeDisabled()
})

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    // No request goes to the provider, so the key of this test is never checked
    test(`the owner sets, replaces and removes the key, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await page.setViewportSize(viewport)
        await login(page, { startAt: server.url })
        await openSettingsItem(page, ITEM)
        await expect(status(page)).toContainText('No key is set')
        await expect(keyState(page)).toHaveText('Not set')
        await expect(command(page)).toHaveCount(0)

        await keyInput(page).fill('first-key-of-the-test')
        await askForProof(page, `${SETTINGS_ROUTE}/*`)
        await saveKey(page).click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await expect(keyState(page)).toHaveText('Set')
        await expect(keyInput(page)).toHaveValue('')
        await expect(status(page)).toContainText('Classification is on')
        await expect(verify(page)).toBeEnabled()
        const kept = await page.evaluate(() =>
            JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.body.innerHTML])
        )
        expect(kept).not.toContain('first-key-of-the-test')

        await keyInput(page).fill('second-key-of-the-test')
        await saveKey(page).click()
        await expect(keyInput(page)).toHaveValue('')
        await expect(keyState(page)).toHaveText('Set')

        await page.getByTestId('classifier-key-secret-remove').click()
        await page.getByTestId('classifier-key-secret-remove-confirm').click()
        await expect(keyState(page)).toHaveText('Not set')
        await expect(status(page)).toContainText('No key is set')
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)
    })
}

test('a key of the configuration of the server cannot be changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings(
        { FERROBASE_PKG_CORE_CLASSIFIER_API_KEY: 'key-of-the-environment' },
        () => startSecondServer()
    )
    await login(page, { startAt: server.url })
    await openSettingsItem(page, ITEM)
    await expect(keyState(page)).toHaveText('Set')
    await expect(
        page.getByText('The configuration of the server sets this value. Change it there.')
    ).toBeVisible()
    await expect(keyInput(page)).toHaveCount(0)
    await expect(command(page)).toHaveCount(0)
    await expect(status(page)).toContainText('A key is set.')
})

test('a refusal of the server shows above the numbers, and they stay', async ({ page }) => {
    // In place of the server: the form refuses each number that the server refuses
    const error = { code: 'rejected', reason: 'refused', message: 'Not these numbers.' }
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id } = JSON.parse(String(message))
            if (t !== 'write') server.send(message)
            else socket.send(JSON.stringify({ t: 'writeResult', id, ok: false, error }))
        })
    })
    await login(page)
    await openSettingsItem(page, ITEM)
    await budget(page).fill('7')
    await autoAction(page).fill('0.8')
    await save(page).click()
    await expect(page.getByTestId('classifier-error')).toContainText('Not these numbers.')
    await expect(budget(page)).toHaveValue('7')
    await expect(autoAction(page)).toHaveValue('0.8')
    await expect(save(page)).toBeEnabled()
})

test('a number typed during a save stays, and can be saved', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    let holdWrites = false
    let release = () => {}
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            if (!holdWrites || JSON.parse(String(message)).t !== 'write') server.send(message)
            else release = () => server.send(message)
        })
    })
    await openAsAdmin(page, second)
    await expect(budget(page)).toHaveValue('5')
    holdWrites = true
    await budget(page).fill('7')
    await save(page).click()
    await expect(save(page)).toBeDisabled()
    await budget(page).fill('8')
    await expect(save(page)).toBeDisabled()
    holdWrites = false
    release()
    await expect(save(page)).toBeEnabled()
    await expect(budget(page)).toHaveValue('8')
    await save(page).click()
    await expect(save(page)).toBeDisabled()
    await expect(page.getByTestId('classifier-month-spend')).toContainText('of $8.00')
})

/** The connection breaks after the call went out. */
const NO_ANSWER = Symbol('no answer')

interface Answers {
    status: unknown
    verify: unknown
}

/** Answers the two functions of the classifier in place of the server. The test can change `answers` later. */
async function answerCalls(page: Page, answers: Answers): Promise<void> {
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id, name } = JSON.parse(String(message))
            const isStatus = name === 'core.classifierStatus'
            if (t !== 'call' || !(isStatus || name === 'core.classifierVerify')) {
                server.send(message)
                return
            }
            const answer = isStatus ? answers.status : answers.verify
            // The client then ends each call that it sent with `unknown_outcome`, and connects again
            if (answer === NO_ANSWER) {
                void socket.close()
                return
            }
            const result = answer instanceof Error ? { ok: false } : { ok: true, value: answer }
            const error = { code: 'rejected', reason: 'refused', message: 'no' }
            socket.send(JSON.stringify({ t: 'callResult', id, ...result, error }))
        })
    })
}

test('a pause says what to do, and a check that works ends it on the screen', async ({ page }) => {
    const answers: Answers = {
        status: { available: false, state: 'auth_failed', hasKey: true },
        verify: { ok: false, error: 'authentication_failed' },
    }
    await answerCalls(page, answers)
    await login(page)
    await openSettingsItem(page, ITEM)
    await expect(status(page)).toContainText('The provider refused the key')
    const result = page.getByTestId('classifier-verify-result')
    // A screen reader says only the change of a region that is there already
    await expect(result).toHaveAttribute('aria-live', 'polite')
    await expect(result).toHaveText('')

    await verify(page).click()
    await expect(result).toHaveText('The provider refused the key.')
    answers.verify = { ok: false, error: 'a_new_code' }
    await verify(page).click()
    await expect(result).toHaveText('The check did not work. Try again later.')

    answers.verify = { ok: true, error: '' }
    answers.status = { available: true, state: 'ok', hasKey: true }
    await verify(page).click()
    await expect(result).toHaveText('The connection works.')
    await expect(status(page)).toContainText('Classification is on')

    // The state after this check did not load, so the page does not show the old one
    answers.verify = { ok: false, error: 'authentication_failed' }
    answers.status = new Error('refused')
    await verify(page).click()
    await expect(result).toHaveText('The provider refused the key.')
    await expect(page.getByTestId('classifier-status-failure')).toBeVisible()
    await expect(status(page)).toHaveText('')
})

// Each check is a request that costs money, so the text does not only say "try again"
test('a check whose answer got lost says that it may have run', async ({ page }) => {
    const answers: Answers = {
        status: { available: true, state: 'ok', hasKey: true },
        verify: NO_ANSWER,
    }
    await answerCalls(page, answers)
    await login(page)
    await openSettingsItem(page, ITEM)
    await verify(page).click()
    await expect(page.getByText('The check may have run')).toBeVisible()
    await expect(page.getByText('Your change')).toHaveCount(0)
    await expect(verify(page)).toBeEnabled()
})

for (const [state, text] of [
    ['no_credits', 'has no credits'],
    ['access_denied', 'may not use the model'],
    ['a_new_state', 'Classification is paused'],
]) {
    test(`the pause ${state} has its text`, async ({ page }) => {
        await answerCalls(page, {
            status: { available: false, state, hasKey: true },
            verify: null,
        })
        await login(page)
        await openSettingsItem(page, ITEM)
        await expect(status(page)).toContainText(text)
        await expect(verify(page)).toBeEnabled()
    })
}

test('a state that did not load says so, and loads after another try', async ({ page }) => {
    const answers: Answers = { status: new Error('refused'), verify: null }
    await answerCalls(page, answers)
    await login(page)
    await openSettingsItem(page, ITEM)
    const failure = page.getByTestId('classifier-status-failure')
    await expect(failure).toContainText('This setting did not load.')
    await expect(status(page)).toHaveAttribute('aria-live', 'polite')
    await expect(status(page)).toHaveText('')
    await expect(verify(page)).toBeDisabled()
    answers.status = { available: true, state: 'ok', hasKey: true }
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(status(page)).toContainText('Classification is on')
    await expect(failure).toHaveCount(0)
})

test('a member has no item for it, and does not open it at its address', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember('member')
    await loginAs(page, email, password)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-account-about')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByText(ITEM, { exact: true })).toHaveCount(0)

    // full load: the test is of the address that a person types, because the app has no link to it for a member
    await page.goto('/a/settings/ai-classification')
    await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
    await expect(budget(page)).toHaveCount(0)
    await expect(verify(page)).toHaveCount(0)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('an admin saves the budget', async ({ page, startSecondServer }) => {
        const saves = watchSaves(page)
        const server = await startSecondServer()
        await openAsAdmin(page, server)
        await expect(budget(page)).toHaveValue('5')
        await budget(page).fill('20')
        await save(page).click()
        await expect(save(page)).toBeDisabled()
        await expect(page.getByTestId('classifier-month-spend')).toContainText('of $20.00')
        await expect.poll(() => savesOf(saves, 20)).toHaveLength(1)
        await page.reload()
        await expect(budget(page)).toHaveValue('20')
    })
})
