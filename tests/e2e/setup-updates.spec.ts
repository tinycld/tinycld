// The question about automatic updates in the Apps step of the setup. `core-alone/setup-wizard.spec.ts` has the step
// of an app with no feature package.
import type { Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { login, PHONE, TEST_USER_PASSWORD } from './helpers'
import { SETTINGS_ROUTE, watchSettingWrites } from './operator-writes'
import {
    CORE_STEP_IDS,
    continueSetupStep,
    expectSetupStep,
    setupDone,
    setupStep,
    skipSetupStep,
} from './setup-helpers'

test.use({ seedEnv: 'test-setup', timezoneId: 'Europe/Berlin' })

const { workspace: WORKSPACE, apps: APPS } = CORE_STEP_IDS

const autoSwitch = (page: Page) => page.getByTestId('setup-updates-auto')

async function openAppsStep(page: Page, server: TestServer): Promise<void> {
    await login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })
    await skipSetupStep(page, WORKSPACE)
    await expectSetupStep(page, APPS)
}

/** Loads the Apps step again, so what it shows is what the server has. */
async function reopenAppsStep(page: Page, server: TestServer): Promise<void> {
    await page.goto(`${server.url}/a/setup/core~apps`)
    await expectSetupStep(page, APPS)
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner turns automatic updates on and off in the Apps step, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await openAppsStep(page, server)
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
        await autoSwitch(page).click()
        await continueSetupStep(page, APPS)
        await expect(setupDone(page)).toBeVisible()
        expect(writes).toEqual(['upgrades.timeZone', 'upgrades.auto'])

        writes.length = 0
        await reopenAppsStep(page, server)
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
        await autoSwitch(page).click()
        await continueSetupStep(page, APPS)
        await expect(setupDone(page)).toBeVisible()
        expect(writes).toEqual(['upgrades.auto'])

        writes.length = 0
        await reopenAppsStep(page, server)
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
        await continueSetupStep(page, APPS)
        await expect(setupDone(page)).toBeVisible()
        expect(writes).toEqual([])
    })
}

test('a save after an old sign-in asks for the password, and keeps the choice', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await openAppsStep(page, server)
    await autoSwitch(page).click()
    await server.clock.advance(60 * 60 * 1000)
    await continueSetupStep(page, APPS)
    await expect(page.getByTestId('reauth-password')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('reauth-password')).toHaveCount(0)
    await expectSetupStep(page, APPS)
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')

    await continueSetupStep(page, APPS)
    await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
    await page.getByTestId('reauth-submit').click()
    await expect(setupDone(page)).toBeVisible()
    expect(writes.at(-1)).toBe('upgrades.auto')
    await page.goto(`${server.url}/a/settings/updates`)
    await expect(page.getByTestId('updates-auto')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('updates-time-zone')).toHaveValue('Europe/Berlin')
})

test('a save that the server refuses stays on the step with its error', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAppsStep(page, server)
    await page.route(`**${SETTINGS_ROUTE}/*`, route =>
        route.fulfill({
            status: 400,
            json: { error: { code: 'invalid_value', message: 'refused' } },
        })
    )
    await autoSwitch(page).click()
    await continueSetupStep(page, APPS)
    await expect(page.getByText('The server does not accept this value.')).toBeVisible()
    await expectSetupStep(page, APPS)
})

test('Skip writes nothing', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await openAppsStep(page, server)
    await autoSwitch(page).click()
    await skipSetupStep(page, APPS)
    await expect(setupDone(page)).toBeVisible()
    expect(writes).toEqual([])
})
