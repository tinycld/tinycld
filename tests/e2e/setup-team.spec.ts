// The Team step of the setup. The seed of this file has only the owner, so the step is open: with a second person it is
// done. `setup-steps.spec.ts` has the place of the step in the list, and `invite-flow.spec.ts` the actions on a link.
import type { Page } from '@playwright/test'
import { deleteUser, newMemberOf } from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { expect, type TestServer, test } from './harness/test'
import { login, loginAs, newInvitedUser, PHONE, shownInvitePath, TEST_USER_NAME } from './helpers'
import {
    CORE_STEP_IDS,
    continueSetupStep,
    expectSetupStep,
    inviteFromSetup,
    SETUP_CONTINUE_TEST_ID,
    setupDone,
    setupStep,
    skipSetupStep,
} from './setup-helpers'

test.use({ seedEnv: 'test-setup-alone' })

const { workspace: WORKSPACE, team: TEAM } = CORE_STEP_IDS

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const people = (page: Page) => page.getByTestId('setup-people').getByRole('listitem')
const goOn = (page: Page) => setupStep(page, TEAM).getByTestId(SETUP_CONTINUE_TEST_ID)
const role = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })

const openTeam = (page: Page, server: TestServer) =>
    login(page, { startAt: `${server.url}/a/setup/core~team`, landed: setupStep(page, TEAM) })

for (const { layout, options } of [
    { layout: 'in a wide window', options: {} },
    { layout: 'on a phone', options: { viewport: PHONE } },
]) {
    test.describe(layout, () => {
        test.use(options)

        test('the owner invites the team', async ({ page, startSecondServer }) => {
            const server = await startSecondServer()
            await login(page, { startAt: `${server.url}/`, landed: setupStep(page, WORKSPACE) })
            await skipSetupStep(page, WORKSPACE)
            await continueSetupStep(page, CORE_STEP_IDS.apps)
            await expectSetupStep(page, TEAM)
            // And not the first field, which would open the keyboard of a phone
            await expect(heading(page)).toBeFocused()
            await expect(people(page)).toHaveText([new RegExp(`${TEST_USER_NAME}.*Owner`)])
            await expect(goOn(page)).toBeDisabled()
            await expect(page.getByRole('radio')).toHaveCount(2)
            await expect(role(page, 'Member')).toBeChecked()

            const first = newInvitedUser('Zoe')
            await inviteFromSetup(page, first)
            const path = await shownInvitePath(page)
            await expect(people(page)).toHaveText([/Owner/, /Zoe Person.*Member/])
            await expect(goOn(page)).toBeEnabled()
            await expect(page.getByTestId('invite-name')).toHaveValue('')
            await expect(page.getByTestId('invite-email')).toHaveValue('')

            // The next person, whose email is not complete at its first letter
            await page.getByTestId('invite-email').pressSequentially('a')
            await expect(page.getByTestId('invite-email')).toHaveValue('a')
            await expect(
                page.getByText('Enter a valid email address', { exact: true })
            ).toHaveCount(0)
            await role(page, 'Admin').click()
            const { email } = newInvitedUser('Ann')
            await inviteFromSetup(page, { email })
            await expect(page.getByTestId('invite-link-mailed')).toContainText(email)
            expect(await shownInvitePath(page)).not.toBe(path)
            await expect(page.getByTestId('invite-link-url')).toHaveCount(1)
            // By name, and not by role. Without a name, the list shows the email.
            await expect(people(page)).toHaveText([
                new RegExp(`${email}.*Admin`),
                /Owner/,
                /Zoe Person.*Member/,
            ])
            await expect(role(page, 'Member')).toBeChecked()
            const width = await page.evaluate(() => document.documentElement.scrollWidth)
            expect(width).toBe(page.viewportSize()?.width)

            await continueSetupStep(page, TEAM)
            await expect(setupDone(page)).toBeVisible()
            await page.goBack()
            await expectSetupStep(page, TEAM)
            await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
        })
    })
}

test('a person who was deleted does not count', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await openTeam(page, server)
    await expect(goOn(page)).toBeDisabled()
    const { email } = await newMemberOf(server)
    await expect(people(page)).toHaveCount(2)
    await expect(goOn(page)).toBeEnabled()
    await deleteUser(server, email)
    await expect(people(page)).toHaveCount(1)
    await expect(goOn(page)).toBeDisabled()
    await skipSetupStep(page, TEAM)
    await expectSetupStep(page, WORKSPACE)
})

test('Continue waits for the answer of an invite, which has the only copy of the link', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const released = Promise.withResolvers<void>()
    await page.route('**/api/auth/admin/users', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        const response = await route.fetch()
        await released.promise
        await route.fulfill({ response })
    })
    await openTeam(page, server)
    // Not `inviteFromSetup`, which waits for the end of the invite
    await page.getByTestId('invite-email').fill(newInvitedUser('Waits').email)
    await page.getByTestId('setup-invite-send').click()
    await expect(people(page)).toHaveCount(2)
    await expect(goOn(page)).toBeDisabled()
    released.resolve()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await expect(goOn(page)).toBeEnabled()
})

test('with no free seat the step says so, offers no guest, and can be skipped', async ({
    page,
    startSecondServer,
}) => {
    const oneSeat = { FERROBASE_PKG_CORE_MAX_USERS: '1' }
    const server = await withSettings(oneSeat, () => startSecondServer())
    await openTeam(page, server)
    await expect(page.getByTestId('setup-no-seat')).toContainText('No seat is free (1 of 1 in use)')
    await expect(page.getByRole('radio')).toHaveCount(2)
    await expect(role(page, 'Member')).toBeDisabled()
    await expect(role(page, 'Admin')).toBeDisabled()
    await expect(page.getByTestId('setup-invite-send')).toBeDisabled()
    // The Enter key does not look at the button
    await page.getByTestId('invite-email').fill(newInvitedUser('Seatless').email)
    await page.getByTestId('invite-email').press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: 'No seat is free.' })).toBeVisible()
    await expect(people(page)).toHaveCount(1)
    await skipSetupStep(page, TEAM)
    await expectSetupStep(page, WORKSPACE)
})

test('an admin invites only members', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const { email, password } = await newMemberOf(server, 'admin')
    const landed = setupStep(page, TEAM)
    await loginAs(page, email, password, { startAt: `${server.url}/a/setup/core~team`, landed })
    await expect(role(page, 'Member')).toBeChecked()
    await expect(page.getByRole('radio')).toHaveCount(1)
    await inviteFromSetup(page, newInvitedUser('Below'))
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
})

test('a package adds a part above the invite form, and a part that throws breaks nothing', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openTeam(page, server)
    const part = page.getByTestId('stepstub-team-part')
    await expect(part).toBeVisible()
    const name = page.getByTestId('invite-name')
    const topOf = async (target: typeof part) => (await target.boundingBox())?.y
    expect(await topOf(part)).toBeLessThan((await topOf(name)) ?? 0)

    await page.evaluate(() => localStorage.setItem('stepstub', 'part'))
    await page.reload()
    await expectSetupStep(page, TEAM)
    await expect
        .poll(() => page.evaluate(() => localStorage.getItem('stepstub.threw')))
        .toBe('part')
    await expect(part).toHaveCount(0)
    await inviteFromSetup(page, newInvitedUser('Still'))
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
})
