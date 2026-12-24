// The setup steps in an app with packages: the Apps step, the setup of an owner that an admin goes through, and a server
// that needs no setup. `core-alone/setup-wizard.spec.ts` has the setup with no app to choose.
import type { Page } from '@playwright/test'
import { newMemberOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { watchSaves } from './held-writes'
import { appShell, clearSession, login, loginAs } from './helpers'
import {
    anySetupStep,
    CORE_STEP_IDS,
    continueSetupStep,
    expectSetupStep,
    openAppFromSetup,
    setupDone,
    setupStep,
    setupWorkspaceName,
    skipSetupStep,
} from './setup-helpers'

test.use({ seedEnv: 'test-setup' })

const { workspace: WORKSPACE, apps: APPS } = CORE_STEP_IDS

const openSetup = (page: Page, server: TestServer, landed: string = WORKSPACE) =>
    login(page, { startAt: `${server.url}/`, landed: setupStep(page, landed) })

test('the owner hides an app in the Apps step', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await openSetup(page, server)
    await skipSetupStep(page, WORKSPACE)
    await expectSetupStep(page, APPS)
    const note = page.getByRole('checkbox', { name: 'Note Stub', exact: true })
    const shortcut = page.getByRole('checkbox', { name: 'Shortcut Stub', exact: true })
    await expect(shortcut).toBeChecked()
    // Not a fixed number: each new fixture package with a page is one more app
    const chosen = page.getByRole('checkbox', { checked: true })
    const others = (await chosen.count()) - 1
    await note.click()
    await expect(note).not.toBeChecked()
    await expect(chosen).toHaveCount(others)
    await continueSetupStep(page, APPS)
    await expect(setupDone(page)).toContainText(
        others === 1 ? 'ready1 app is ready' : `ready${others} apps are ready`
    )
    await openAppFromSetup(page)
    await expect(page.getByTestId('nav-shortcutstub')).toBeVisible()
    await expect(page.getByTestId('nav-notestub')).toHaveCount(0)
})

test('an admin does steps of the setup, and the owner still gets the next one', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const saves = watchSaves(page)
    const { email, password } = await newMemberOf(server, 'admin')
    // The start is the app as usual
    await loginAs(page, email, password, { startAt: `${server.url}/` })
    await expect(page.getByTestId(/^pkg-active-/)).toBeVisible()
    await expect(anySetupStep(page)).toHaveCount(0)

    await page.goto(`${server.url}/a/setup/next`)
    await expectSetupStep(page, WORKSPACE)
    await setupWorkspaceName(page).fill('Harbor Dental')
    await continueSetupStep(page, WORKSPACE)
    // The Apps step is only for the owner
    await expect(setupDone(page)).toBeVisible()
    await openAppFromSetup(page)
    await expect.poll(() => saves).toHaveLength(3)

    await clearSession(page)
    await openSetup(page, server, APPS)
    expect(saves.join()).not.toContain('completedAt')
})

test('a server that a seed made has no setup, also at its address', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer('test')
    const saves = watchSaves(page)
    await login(page, { startAt: `${server.url}/a/setup/next` })
    for (const step of ['core.workspace', 'core.apps', 'done']) {
        await page.goto(`${server.url}/a/setup/${step}`)
        await expect(appShell(page)).toBeVisible()
        await expect(page).not.toHaveURL(/\/setup\//)
    }
    expect(saves).toEqual([])
})
