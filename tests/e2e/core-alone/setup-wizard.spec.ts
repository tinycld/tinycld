// The setup steps of a new server. This app has no feature package, so its Apps step has no app to choose, only the
// question about automatic updates for the owner: `../setup-steps.spec.ts` has the step with apps. A test that saves has
// a server of its own, because the state of the setup is one for each server.
import type { Page } from '@playwright/test'
import { newMemberOf } from '../harness/accounts'
import { expect, type TestServer, test } from '../harness/test'
import { untilIdle } from '../held-files'
import { holdWrites, watchSaves } from '../held-writes'
import { appShell, clearSession, login, loginAs, PHONE } from '../helpers'
import { watchSettingWrites } from '../operator-writes'
import { drawPicture } from '../pictures'
import { serverSwitch } from '../server-switch'
import {
    anySetupStep,
    attachSetupLogo,
    CORE_STEP_IDS,
    completeSetupBySkipping,
    continueSetupStep,
    expectSetupStep,
    openAppFromSetup,
    SETUP_CONTINUE_TEST_ID,
    SETUP_SKIP_TEST_ID,
    setupDone,
    setupStep,
    setupWorkspaceName,
    skipSetupStep,
} from '../setup-helpers'

test.use({ seedEnv: 'test-setup' })

const { workspace: WORKSPACE, apps: APPS, email: EMAIL } = CORE_STEP_IDS

const openSetup = (page: Page, server: TestServer) =>
    login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })

const heading = (page: Page) => page.getByRole('heading', { level: 1 })

test('a new organization is set up, left and opened again', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const saves = watchSaves(page)
    await openSetup(page, server)
    await expect(appShell(page)).toHaveCount(0)
    await expect(heading(page)).toHaveCount(1)
    await expect(heading(page)).toBeFocused()
    await expect(page.getByRole('listitem').and(page.locator('[aria-current="step"]'))).toHaveText(
        'Organization'
    )

    await continueSetupStep(page, WORKSPACE)
    await expect(page.getByText('Enter a name', { exact: true })).toBeVisible()
    expect(saves).toEqual([])

    await setupWorkspaceName(page).fill('Harbor Dental')
    await page.getByTestId('brand-color-input').fill('#1E40AF')
    await continueSetupStep(page, WORKSPACE)
    await expectSetupStep(page, APPS)
    await continueSetupStep(page, APPS)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toContainText('Harbor Dental is ready')
    // The three accounts of the seed
    await expect(setupDone(page)).toContainText('Your organization has 3 people.')
    await expect(setupDone(page).getByRole('button')).toHaveText('Open Harbor Dental')
    await expect(heading(page)).toBeFocused()
    // Without the row of the setup, a name says that the setup is not for this server
    await expect.poll(() => saves).toHaveLength(5)
    expect(saves[0]).toContain('setup.wizard')
    expect(saves[1]).toContain('"Harbor Dental"')
    expect(saves[1]).toContain('"#1e40af"')
    expect(saves[2]).toContain(WORKSPACE)
    expect(saves[3]).toContain(APPS)
    expect(saves[4]).toContain(EMAIL)

    await clearSession(page)
    // Not the first step
    await login(page, { startAt: `${server.url}/`, landed: setupDone(page) })
    await openAppFromSetup(page)
    await expect.poll(() => saves.at(-1)).toContain('completedAt')
    // full load: a new load of the second server shows that the steps stay closed
    await page.goto(`${server.url}/a`)
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await expect(anySetupStep(page)).toHaveCount(0)
})

// full load: the start of a second server after a save is the subject
test('a logo that is saved first does not end the setup', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const saves = watchSaves(page)
    await openSetup(page, server)
    const blue = await drawPicture(page, { width: 40, height: 40, fill: '#0000ff' })
    await attachSetupLogo(page, blue)
    await expect(page.getByTestId('avatar-preview-image')).toBeVisible()
    await expect.poll(() => saves).toHaveLength(2)
    expect(saves[0]).toContain('setup.wizard')
    expect(saves[1]).toContain('"logo"')
    await page.goto(`${server.url}/`)
    await expectSetupStep(page, WORKSPACE)
})

// full load: a second tab on a second server, and the typed address of a step
test('a tab that is behind does not open the steps again', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await openSetup(page, server)
    const behind = await page.context().newPage()
    const saves = watchSaves(behind)
    await behind.goto(`${server.url}/`)
    await expectSetupStep(behind, WORKSPACE)
    // The end in the other tab must not take away what the user types here
    await setupWorkspaceName(behind).fill('Harbor')

    await completeSetupBySkipping(page)
    await expect(setupWorkspaceName(behind)).toHaveValue('Harbor')
    await continueSetupStep(behind, WORKSPACE)
    await expect(appShell(behind)).toBeVisible()
    // The name, and then the state
    await expect.poll(() => saves).toHaveLength(2)
    await behind.goto(`${server.url}/a/setup/core~workspace`)
    await expect(appShell(behind)).toBeVisible()
    await expect(anySetupStep(behind)).toHaveCount(0)
})

test('a member never gets the steps', async ({ page, newMember }) => {
    const { email, password } = await newMember('member')
    // Also not for a moment
    await page.addInitScript(() => {
        const seen = Object.assign(window, { seenSetup: false })
        const look = () => {
            if (document.querySelector('[data-testid^="setup-"]')) seen.seenSetup = true
        }
        new MutationObserver(look).observe(document, { childList: true, subtree: true })
    })
    const hasSeenSetup = () =>
        page.evaluate(() => (window as unknown as { seenSetup: boolean }).seenSetup)
    await loginAs(page, email, password, { startAt: '/' })
    await expect(page.getByTestId('settings-index')).toBeVisible()
    expect(await hasSeenSetup()).toBe(false)
    // full load: the member types the address of a step, the app has no link to it
    for (const step of ['next', 'core~workspace', 'done']) {
        await page.goto(`/a/setup/${step}`)
        await expect(appShell(page)).toBeVisible()
        expect(await hasSeenSetup()).toBe(false)
    }
})

test('an admin gets the steps, and a step that is not there leads to the next one', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { email, password } = await newMemberOf(server, 'admin')
    const landed = setupStep(page, WORKSPACE)
    await loginAs(page, email, password, { startAt: `${server.url}/a/setup/core~none`, landed })
    await completeSetupBySkipping(page)
})

test('a refused save keeps the step and its text, and a second press sends nothing', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = await holdWrites(page)
    await openSetup(page, server)
    writes.start()
    const skip = setupStep(page, WORKSPACE).getByTestId(SETUP_SKIP_TEST_ID)
    await skip.click()
    await writes.arrived()
    await expect(skip).toBeDisabled()
    await writes.refuse('rule_denied')
    await expect(page.getByTestId('toast-card')).toBeVisible()
    await expect(skip).toBeEnabled()
    writes.stop()

    await setupWorkspaceName(page).fill('Harbor')
    writes.start()
    await continueSetupStep(page, WORKSPACE)
    // The row of the setup, and then the name
    await writes.accept()
    await writes.refuse({
        code: 'rejected',
        reason: 'refused',
        message: 'Not this.',
        field: 'name',
    })
    await expect(setupStep(page, WORKSPACE).getByText('Not this.', { exact: true })).toBeVisible()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor')

    // A refusal that is about no field stays until the user changes something
    await continueSetupStep(page, WORKSPACE)
    await writes.refuse('rule_denied')
    const refusal = page.getByTestId('setup-workspace-error')
    await expect(refusal).toBeVisible()
    await page.getByRole('button', { name: 'Orange', exact: true }).click()
    await expect(refusal).toHaveCount(0)
    writes.stop()
    await continueSetupStep(page, WORKSPACE)
    await expectSetupStep(page, APPS)
})

test('a loss of the connection keeps the text, and the save works when it is back', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const down = await serverSwitch(page)
    // The app waits longer between its tries at each failure, and the test does not
    await page.clock.install()
    await openSetup(page, server)
    await setupWorkspaceName(page).fill('Harbor Dental')
    await down.start()
    const next = setupStep(page, WORKSPACE).getByTestId(SETUP_CONTINUE_TEST_ID)
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(next).toBeDisabled({ timeout: 500 })
    }).toPass()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor Dental')
    await down.stop()
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(next).toBeEnabled({ timeout: 500 })
    }).toPass()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor Dental')
    await next.click()
    await continueSetupStep(page, APPS)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toContainText('Harbor Dental is ready')
})

test('the browser goes back to a step, and the list opens one', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openSetup(page, server)
    await setupWorkspaceName(page).fill('Harbor')
    await continueSetupStep(page, WORKSPACE)
    await continueSetupStep(page, APPS)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toBeVisible()
    await page.goBack()
    await expectSetupStep(page, EMAIL)
    await page.goBack()
    await expectSetupStep(page, APPS)
    await page.goBack()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor')
    await expect(heading(page)).toBeFocused()
    await page.goForward()
    await expectSetupStep(page, APPS)
    await page.goForward()
    await expectSetupStep(page, EMAIL)
    await page.goForward()
    await setupDone(page).waitFor()
    await page.getByRole('link', { name: 'Organization, done' }).click()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor')
    // Nothing changed, so nothing but the state of the setup is saved
    await continueSetupStep(page, WORKSPACE)
    await openAppFromSetup(page)
})

test('after Skip and a Back, the focus is on the heading, and Space does not skip again', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openSetup(page, server)
    await setupStep(page, WORKSPACE).getByTestId(SETUP_SKIP_TEST_ID).press('Enter')
    await expectSetupStep(page, APPS)
    await expect(heading(page)).toBeFocused()
    await page.goBack()
    await expect(setupStep(page, WORKSPACE)).toBeVisible()
    await untilIdle(page)
    await expect(heading(page)).toBeFocused()
    await page.keyboard.press('Space')
    await untilIdle(page)
    await expect(setupStep(page, WORKSPACE)).toBeVisible()
})

// The step does not fit in these low windows, as on a phone with its keyboard open
for (const viewport of [
    { width: 1280, height: 360 },
    { ...PHONE, height: 420 },
]) {
    test(`Continue far below a bad name goes to the name, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await openSetup(page, server)
        await page.setViewportSize(viewport)
        const name = setupWorkspaceName(page)
        await name.fill('')
        const next = setupStep(page, WORKSPACE).getByTestId(SETUP_CONTINUE_TEST_ID)
        await next.scrollIntoViewIfNeeded()
        await expect(name).not.toBeInViewport()
        await next.click()
        await expect(name).toBeFocused()
        await expect(name).toBeInViewport({ ratio: 1 })
        await expect(page.getByText('Enter a name')).toBeVisible()
        await page.keyboard.type('Harbor Dental')
        await continueSetupStep(page, WORKSPACE)
        await continueSetupStep(page, APPS)
        await continueSetupStep(page, EMAIL)
        await expect(setupDone(page)).toContainText('Harbor Dental')
    })
}

test('a step whose file does not come does not stop the setup', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    // The build gives no name to the file of a step, so a text of the step tells which one it is
    const file = '**/assets/chunk-*.js'
    let refused = 0
    await page.route(file, async route => {
        const response = await route.fetch()
        const body = await response.text()
        if (!body.includes('setup-workspace-error')) return route.fulfill({ response, body })
        refused += 1
        return route.abort()
    })
    // The app waits between its tries for the file, and the test does not
    await page.clock.install()
    const landed = page.getByRole('progressbar').or(setupStep(page, APPS)).first()
    await login(page, { startAt: `${server.url}/`, landed })
    await expect.poll(() => refused).toBeGreaterThan(0)
    await expect(async () => {
        await page.clock.fastForward(5_000)
        await expect(setupStep(page, APPS)).toBeVisible({ timeout: 100 })
    }).toPass()
    // The last page says that a step is absent
    await skipSetupStep(page, APPS)
    await skipSetupStep(page, EMAIL)
    const failure = page.getByTestId('setup-steps-failure')
    await expect(setupDone(page)).toBeVisible()
    await expect(failure).toBeVisible()
    await page.unroute(file)
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(failure).toHaveCount(0)
    await page.getByRole('link', { name: 'Organization, not done' }).click()
    await expectSetupStep(page, WORKSPACE)
})

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`with no app, the Apps step asks only about automatic updates, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await openSetup(page, server)
        await skipSetupStep(page, WORKSPACE)
        await expectSetupStep(page, APPS)
        await expect(heading(page)).toHaveText('Automatic updates')
        await expect(page.getByRole('checkbox')).toHaveCount(0)
        await page.getByTestId('setup-updates-auto').click()
        await continueSetupStep(page, APPS)
        await continueSetupStep(page, EMAIL)
        await expect(setupDone(page)).toBeVisible()
        expect(writes.at(-1)).toBe('upgrades.auto')
    })
}

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the owner goes through the steps', async ({ page, startSecondServer }) => {
        const server = await startSecondServer()
        await openSetup(page, server)
        const width = () => page.evaluate(() => document.documentElement.scrollWidth)
        expect(await width()).toBe(PHONE.width)
        await setupWorkspaceName(page).fill('Harbor Dental')
        await continueSetupStep(page, WORKSPACE)
        await expectSetupStep(page, APPS)
        expect(await width()).toBe(PHONE.width)
        await continueSetupStep(page, APPS)
        await expectSetupStep(page, EMAIL)
        expect(await width()).toBe(PHONE.width)
        await continueSetupStep(page, EMAIL)
        await expect(setupDone(page)).toBeVisible()
        expect(await width()).toBe(PHONE.width)
        await openAppFromSetup(page)
    })
})
