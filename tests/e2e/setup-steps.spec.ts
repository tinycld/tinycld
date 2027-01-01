// The setup steps in an app with packages: the Apps step, a step of a package, the setup of an owner that an admin goes
// through, and a server that needs no setup. `core-alone/setup-wizard.spec.ts` has the setup with no app to choose.
import type { Page } from '@playwright/test'
import { newMemberOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { holdFile } from './held-files'
import { holdWrites, watchSaves } from './held-writes'
import {
    appShell,
    clearSession,
    login,
    loginAs,
    openUserMenu,
    PHONE,
    packageScreen,
    signInAsCollaborator,
} from './helpers'
import { stubNav, TERMS_STUB, termsDialog, termsList } from './package-terms-helpers'
import {
    anySetupStep,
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
} from './setup-helpers'

test.use({ seedEnv: 'test-setup' })

const { workspace: WORKSPACE, apps: APPS, email: EMAIL } = CORE_STEP_IDS
/** The step of `termsstub`, whose terms nobody accepted yet. */
const FEEDING = 'termsstub:feeding'
/** The step of `stepstub`. */
const BAD = 'stepstub:bad'

/** Tells `stepstub` what goes wrong in its step, which does not show without this. */
const breakStep = (page: Page, fault: 'screen' | 'hook' | 'silent') =>
    page.addInitScript(value => localStorage.setItem('stepstub', value), fault)

/** Records the clock of the page when it draws `testId` for the first time. Call it before the page loads. */
async function recordFirstShow(page: Page, testId: string): Promise<() => Promise<number>> {
    await page.addInitScript(id => {
        const look = () => {
            if ('firstShow' in window || !document.querySelector(`[data-testid="${id}"]`)) return
            Object.assign(window, { firstShow: performance.now() })
        }
        new MutationObserver(look).observe(document, { childList: true, subtree: true })
    }, testId)
    return () => page.evaluate(() => (window as unknown as { firstShow: number }).firstShow)
}

/** The step in the list beside the page. */
const stepLink = (page: Page, stepId: string) => page.getByTestId(`setup-step-link-${stepId}`)

const openSetup = (page: Page, server: TestServer, landed: string = WORKSPACE) =>
    login(page, { startAt: `${server.url}/`, landed: setupStep(page, landed) })

test('a step that the user opens during a save wins over the next one', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await breakStep(page, 'screen')
    const writes = await holdWrites(page)
    const file = await holdFile(page, /a_setup_stepstub[^/]*_preload\.js/)
    await openSetup(page, server)
    writes.start()
    await skipSetupStep(page, WORKSPACE)
    await writes.arrived()
    await stepLink(page, BAD).click()
    await file.arrived
    writes.stop()
    await writes.accept()
    // The save ended, and with it the wish to go to the next step
    const skip = setupStep(page, WORKSPACE).getByTestId(SETUP_SKIP_TEST_ID)
    await expect(skip).toBeEnabled()
    await file.release()
    await expectSetupStep(page, BAD)
})

test('a step that the user leaves during its save is done', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const writes = await holdWrites(page)
    await openSetup(page, server)
    await setupWorkspaceName(page).fill('Harbor')
    writes.start()
    await continueSetupStep(page, WORKSPACE)
    await writes.arrived()
    await stepLink(page, APPS).click()
    await expectSetupStep(page, APPS)
    writes.stop()
    await writes.accept()
    await expect(stepLink(page, WORKSPACE)).toHaveAccessibleName('Organization, done')
    await expectSetupStep(page, APPS)
    // Not back to the first step
    await continueSetupStep(page, APPS)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toContainText('Harbor')
})

test('the step of the organization keeps what the user types when another admin saves, or during the save', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = await holdWrites(page)
    await openSetup(page, server)
    await setupWorkspaceName(page).fill('Harbor')

    const { email, password } = await newMemberOf(server, 'admin')
    const context = await browser.newContext()
    const other = await context.newPage()
    const landed = setupStep(other, WORKSPACE)
    const startAt = `${server.url}/a/setup/core~workspace`
    await loginAs(other, email, password, { startAt, landed })
    await setupWorkspaceName(other).fill('Acme')
    await other.getByTestId('brand-color-input').fill('#1e40af')
    await continueSetupStep(other, WORKSPACE)
    // Only an owner chooses the apps
    await expect(setupDone(other)).toContainText('Acme')
    await context.close()
    await expect(page.getByText('Another person changed this to Acme')).toBeVisible()
    await expect(page.getByTestId('brand-color-input')).toHaveValue('#1e40af')
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor')

    writes.start()
    await continueSetupStep(page, WORKSPACE)
    await writes.arrived()
    await setupWorkspaceName(page).fill('Harbor Dental')
    writes.stop()
    await writes.accept()
    const next = setupStep(page, WORKSPACE).getByTestId(SETUP_CONTINUE_TEST_ID)
    await expect(next).toBeEnabled()
    await expect(setupWorkspaceName(page)).toHaveValue('Harbor Dental')
    await next.click()
    await expectSetupStep(page, APPS)
    await continueSetupStep(page, APPS)
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toContainText('Harbor Dental')
})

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
    await continueSetupStep(page, EMAIL)
    await expect(setupDone(page)).toContainText(
        others === 1 ? 'ready1 app is ready' : `ready${others} apps are ready`
    )
    await openAppFromSetup(page)
    await expect(page.getByTestId('nav-shortcutstub')).toBeVisible()
    await expect(page.getByTestId('nav-notestub')).toHaveCount(0)
})

test('an app that the owner hides in the setup goes for a member with no new load', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openSetup(page, server)
    const member = await signInAsCollaborator(page, { startAt: `${server.url}/a/notestub` })
    await expect(member.page.getByTestId('notestub-landing')).toBeVisible()
    await skipSetupStep(page, WORKSPACE)
    const note = page.getByRole('checkbox', { name: 'Note Stub', exact: true })
    await note.click()
    await expect(note).not.toBeChecked()

    await expect(member.page.getByTestId('app-turned-off')).toBeVisible()
    await expect(member.page.getByTestId('nav-notestub')).toHaveCount(0)
    await member.page.reload()
    await expect(member.page.getByTestId('app-turned-off')).toBeVisible()
    await expect(member.page.getByTestId('nav-shortcutstub')).toBeVisible()
    await expect(member.page.getByTestId('nav-notestub')).toHaveCount(0)
    await member.close()
})

for (const { layout, options, isPhone } of [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]) {
    test.describe(layout, () => {
        test.use(options)

        test('the owner agrees to the terms in the Apps step, which also shows an app that was hidden', async ({
            page,
            startSecondServer,
        }) => {
            const server = await startSecondServer()
            const saves = watchSaves(page)
            await openSetup(page, server)
            const card = page.getByRole('checkbox', { name: 'Terms Stub', exact: true })
            // The Apps step opens the terms of such an app and does not hide it. The settings do.
            // full load: the screen of the setup has no link to the settings
            await page.goto(`${server.url}/a/settings/apps`)
            await card.click()
            await expect(card).not.toBeChecked()
            await expect.poll(() => saves).toHaveLength(1)
            // full load: the next start of the app goes on with the setup, and no link of the app does
            await page.goto(`${server.url}/`)
            await skipSetupStep(page, WORKSPACE)
            await expectSetupStep(page, APPS)
            await expect(card).not.toBeChecked()
            await expect(card).toContainText('This app has terms. Press to read them.')

            await card.click()
            const dialog = termsDialog(page)
            await expect(dialog.getByTestId('pkg-terms-body')).toContainText(TERMS_STUB.sentence)
            await dialog.getByTestId('pkg-terms-dialog-close').click()
            await expect(dialog).toHaveCount(0)
            await expect(card).not.toBeChecked()
            await expect(card).toContainText('This app has terms.')

            await card.click()
            await dialog.getByTestId('pkg-terms-dialog-agree').click()
            await expect(dialog).toHaveCount(0)
            await expect(card).toBeChecked()
            await expect(card).not.toContainText('This app has terms.')

            // The step of the package is there from now on
            await continueSetupStep(page, APPS)
            await expectSetupStep(page, FEEDING)
            // Its key is between those of two steps of core
            const names = page.getByRole('list', { name: 'Steps' }).getByRole('listitem')
            await expect(names).toHaveText(['Organization', 'Apps', 'Feeding', 'Email', 'Team'])
            await continueSetupStep(page, FEEDING)
            await continueSetupStep(page, EMAIL)
            await openAppFromSetup(page)
            await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
            if (isPhone) await openUserMenu(page)
            await expect(stubNav(page)).toBeVisible()
        })
    })
}

test('the start does not ask about terms that the owner saw in the setup, until the next load', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const saves = watchSaves(page)
    await openSetup(page, server)
    await expect(stepLink(page, APPS)).toBeVisible()
    // The package is closed, so its step is too
    await expect(stepLink(page, FEEDING)).toHaveCount(0)
    await completeSetupBySkipping(page)
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
    await expect.poll(() => saves.at(-1)).toContain('completedAt')
    // full load: the subject is what the next load asks
    await page.goto(`${server.url}/`)
    await expect(termsList(page)).toBeVisible()
})

test('a step whose screen throws can be skipped', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await breakStep(page, 'screen')
    await openSetup(page, server)
    await skipSetupStep(page, WORKSPACE)
    await expectSetupStep(page, BAD)
    const failure = page.getByTestId('setup-step-failure')
    await expect(failure).toContainText('This step had an unexpected error. Try again, or skip it.')
    const heading = page.getByRole('heading', { level: 1 })
    await expect(heading).toHaveText('Bad step')
    await expect(heading).toBeFocused()
    await skipSetupStep(page, BAD)
    await expectSetupStep(page, APPS)
    await expect(failure).toHaveCount(0)
})

test('a step whose hook throws does not show, and the others do', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await breakStep(page, 'hook')
    await openSetup(page, server)
    await expect(stepLink(page, APPS)).toBeVisible()
    await expect(stepLink(page, BAD)).toHaveCount(0)
    await skipSetupStep(page, WORKSPACE)
    await expectSetupStep(page, APPS)
})

test('the setup goes on without a step that gives no answer in 10 seconds', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await breakStep(page, 'silent')
    await page.clock.install()
    const readShownAt = await recordFirstShow(page, `setup-step-${WORKSPACE}`)
    await login(page, { startAt: `${server.url}/`, landed: page.getByRole('progressbar').first() })
    // The clock of the page at the first question to the step: the wait does not start before it
    const readAskedAt = () => page.evaluate(() => localStorage.getItem('stepstub.asked'))
    await expect.poll(readAskedAt).not.toBeNull()
    const askedAt = Number(await readAskedAt())
    // The wait starts when the app also knows the terms of the packages, or after the 2 seconds that the start gives them.
    // Without this line, an answer that is late starts the wait only at the end of the jump of the pause below.
    const readNow = () => page.evaluate(() => performance.now())
    await expect.poll(readNow).toBeGreaterThan(askedAt + 2_000)
    // From here on the clock moves only by `fastForward`, so the time that the test itself takes does not count. The
    // clock runs until the pause, and a pause in the past is an error, so there are some seconds for a slow machine.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000)
    await page.clock.fastForward(Math.max(0, Math.floor(askedAt + 9_900 - (await readNow()))))
    await expect(async () => {
        await page.clock.fastForward(100)
        await expect(setupStep(page, WORKSPACE)).toBeVisible({ timeout: 100 })
    }).toPass({ intervals: [50] })
    // Not earlier: the answer could still come
    expect(await readShownAt()).toBeGreaterThanOrEqual(askedAt + 10_000)
    await expect(stepLink(page, APPS)).toBeVisible()
    await expect(stepLink(page, BAD)).toHaveCount(0)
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

    // full load: no link of the app leads an admin to a step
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

// full load: a person types the address of a step
// the address is the subject: the app leads away from the address of a step
test('a server that a seed made has no setup, also at its address', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer('test')
    const saves = watchSaves(page)
    await login(page, { startAt: `${server.url}/a/setup/next` })
    for (const step of ['core~workspace', 'core~apps', 'done']) {
        await page.goto(`${server.url}/a/setup/${step}`)
        await expect(appShell(page)).toBeVisible()
        await expect(page).not.toHaveURL(/\/setup\//)
    }
    expect(saves).toEqual([])
})
