// The Email step of the setup, in an app with packages. `core-alone/setup-wizard.spec.ts` has the step in the flow of an
// app with no package, and `mail-sending-settings.spec.ts` has the failures of the same form.
import type { Page } from '@playwright/test'
import { newMemberOf } from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { expect, type TestServer, test } from './harness/test'
import { login, loginAs, PHONE } from './helpers'
import { watchSettingWrites } from './operator-writes'
import {
    CORE_STEP_IDS,
    completeSetupBySkipping,
    continueSetupStep,
    expectSetupStep,
    setupDone,
    setupStep,
    skipSetupStep,
} from './setup-helpers'

test.use({ seedEnv: 'test-setup' })

const { workspace: WORKSPACE, apps: APPS, email: EMAIL } = CORE_STEP_IDS
const STARTS =
    'Mail starts after the server restarts. Until then, the Team step gives you a link for each invite.'

const stepLink = (page: Page, stepId: string) => page.getByTestId(`setup-step-link-${stepId}`)

async function openEmailStep(page: Page, server: TestServer): Promise<void> {
    await login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })
    await skipSetupStep(page, WORKSPACE)
    await continueSetupStep(page, APPS)
    await expectSetupStep(page, EMAIL)
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner sets up mail in the Email step, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await openEmailStep(page, server)
        await page.getByTestId('mail-from').fill('crew@example.org')
        await page.getByTestId('mail-host').fill('smtp.example.org')
        await page.getByTestId('mail-sending').click()
        await continueSetupStep(page, EMAIL)
        // The step stays, to say what the save did not start
        await expect(page.getByText(STARTS)).toBeVisible()
        await expectSetupStep(page, EMAIL)
        expect(writes).toEqual(['mail.from', 'mail.smtp.host', 'mail.transport'])
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)

        writes.length = 0
        await continueSetupStep(page, EMAIL)
        await expect(setupDone(page)).toBeVisible()
        expect(writes).toEqual([])
    })
}

// `shortcutstub` and `notestub` give an entry to the slot `core.mailSenders`, and the other fixtures give none
const USES_STEP = 'Shortcut Stub sends its messages with the settings of this step.'
const USES_OWN = 'Note Stub sends its messages with its own settings.'
const senders = (page: Page) => page.getByTestId('setup-mail-sender')

test('the step names the apps that send mail', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await openEmailStep(page, server)
    await expect(senders(page)).toHaveText([USES_STEP, USES_OWN])
})

test('the step does not name an app that is off', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })
    await skipSetupStep(page, WORKSPACE)
    const app = page.getByRole('checkbox', { name: 'Note Stub', exact: true })
    await app.click()
    await expect(app).not.toBeChecked()
    await continueSetupStep(page, APPS)
    await expectSetupStep(page, EMAIL)
    await expect(senders(page)).toHaveText([USES_STEP])
})

test('Continue with no change writes nothing', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await openEmailStep(page, server)
    await expect(page.getByText(STARTS)).toHaveCount(0)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toBeVisible()
    expect(writes).toEqual([])
})

test('there is no step when the configuration of the server sets the sending', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings({ FERROBASE_MAIL_TRANSPORT: 'capture' }, () =>
        startSecondServer()
    )
    await login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })
    await skipSetupStep(page, WORKSPACE)
    await continueSetupStep(page, APPS)
    await expect(setupDone(page)).toBeVisible()
    await expect(stepLink(page, APPS)).toBeVisible()
    await expect(stepLink(page, EMAIL)).toHaveCount(0)
})

test('an admin does not get the step', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const { email, password } = await newMemberOf(server, 'admin')
    const landed = setupStep(page, WORKSPACE)
    await loginAs(page, email, password, { startAt: `${server.url}/a/setup/next`, landed })
    await expect(stepLink(page, CORE_STEP_IDS.team)).toBeVisible()
    await expect(stepLink(page, EMAIL)).toHaveCount(0)
    await completeSetupBySkipping(page)
})
