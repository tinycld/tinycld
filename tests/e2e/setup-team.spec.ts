// The Team step of the setup. The seed of this file has only the owner, so the step is open: with a second person it is
// done. `setup-steps.spec.ts` has the place of the step in the list, and `invite-flow.spec.ts` the actions on a link.
import type { Page } from '@playwright/test'
import { acceptInvite } from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { expect, type TestServer, test } from './harness/test'
import {
    appShell,
    findMember,
    login,
    memberRow,
    newInvitedUser,
    openMembers,
    PHONE,
    sendInvite,
    shownInvitePath,
    TEST_USER_NAME,
} from './helpers'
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
const send = (page: Page) => page.getByTestId('setup-invite-send')
/** What a screen reader speaks. */
const spoken = (page: Page, text: string) =>
    page.locator('[aria-live="polite"]').filter({ hasText: text })

const openTeam = (page: Page, server: TestServer) =>
    login(page, { startAt: `${server.url}/a/setup/core~team`, landed: setupStep(page, TEAM) })

/** Holds an invite of this page: before the server gets it, or its answer. */
async function holdInvite(page: Page, held: 'request' | 'answer') {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    let count = 0
    await page.route('**/api/auth/admin/users', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        count += 1
        const response = held === 'answer' ? await route.fetch() : undefined
        arrived.resolve()
        await released.promise
        await (response ? route.fulfill({ response }) : route.continue())
    })
    return { arrived: arrived.promise, release: released.resolve, count: () => count }
}

/** The list of members in a second page of the same user, while the step stays open in the first one. */
async function openMembersBeside(page: Page, server: TestServer): Promise<Page> {
    const beside = await page.context().newPage()
    // full load: the first load of a second tab
    await beside.goto(`${server.url}/a/settings`)
    await openMembers(beside)
    return beside
}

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
            await continueSetupStep(page, CORE_STEP_IDS.email)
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

test('a person who was deleted does not count, and the link of that person goes away', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openTeam(page, server)
    await expect(goOn(page)).toBeDisabled()
    const user = newInvitedUser('Leaves')
    await inviteFromSetup(page, user)
    await expect(people(page)).toHaveCount(2)
    await expect(goOn(page)).toBeEnabled()
    await expect(page.getByTestId('invite-link-panel')).toBeVisible()
    await expect(spoken(page, `${user.name} is invited`)).toHaveCount(1)

    const beside = await openMembersBeside(page, server)
    await (await findMember(beside, user.email)).click()
    await beside.getByTestId('member-remove').click()
    await beside.getByTestId('member-remove-name').fill(user.name)
    await beside.getByTestId('member-remove-confirm').click()
    await expect(memberRow(beside, user.email)).toHaveCount(0)

    await expect(people(page)).toHaveCount(1)
    await expect(goOn(page)).toBeDisabled()
    await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
    await expect(spoken(page, `${user.name} is invited`)).toHaveCount(0)
    await skipSetupStep(page, TEAM)
    await expectSetupStep(page, WORKSPACE)
})

test('Continue waits for the answer of an invite, and the user can type the next name meanwhile', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const invite = await holdInvite(page, 'answer')
    await openTeam(page, server)
    // Not `inviteFromSetup`, which waits for the end of the invite
    await page.getByTestId('invite-name').fill('Waits Person')
    const first = newInvitedUser('Waits').email
    await page.getByTestId('invite-email').fill(first)
    await send(page).press('Enter')
    await expect(people(page)).toHaveCount(2)
    await expect(goOn(page)).toBeDisabled()
    // A button that is disabled loses the focus of the keyboard
    await expect(send(page)).toBeFocused()
    // A complete second person: only the invite that is on its way stops this press
    await page.getByTestId('invite-email').fill(newInvitedUser('Second').email)
    await send(page).press('Enter')
    await page.getByTestId('invite-email').fill(first)
    await page.getByTestId('invite-name').fill('Next Person')
    await expect(spoken(page, 'Waits Person')).toHaveCount(0)
    invite.release()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    expect(invite.count()).toBe(1)
    await expect(people(page)).toHaveCount(2)
    await expect(goOn(page)).toBeEnabled()
    await expect(spoken(page, 'Waits Person is invited')).toHaveCount(1)
    await expect(page.getByTestId('invite-email')).toHaveValue('')
    await expect(page.getByTestId('invite-name')).toHaveValue('Next Person')
    await expect(page.getByTestId('invite-name')).toBeFocused()
})

test('a user who skips the step during an invite learns where to make a new link', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const invite = await holdInvite(page, 'answer')
    await openTeam(page, server)
    const user = newInvitedUser('Slow')
    await page.getByTestId('invite-name').fill(user.name)
    await page.getByTestId('invite-email').fill(user.email)
    await send(page).click()
    await invite.arrived
    await skipSetupStep(page, TEAM)
    await expectSetupStep(page, WORKSPACE)
    invite.release()
    const toast = page.getByTestId('toast-card')
    await expect(toast).toContainText(`${user.name} is invited`)
    await expect(toast).toContainText('Settings → Members')
    await expect(toast).not.toContainText('accept-invite')

    // The place that the text names
    const beside = await openMembersBeside(page, server)
    await (await findMember(beside, user.email)).click()
    await beside.getByRole('button', { name: 'Make a new link', exact: true }).click()
    await expect(beside.getByTestId('invite-link-url')).toBeVisible()
})

test('after a lost answer, a second press makes no second person, and the step gives a new link', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    let isLost = false
    let count = 0
    await page.route('**/api/auth/admin/users', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        count += 1
        await route.fetch()
        await route.abort()
    })
    // The look for the invite, which goes out after the lost answer
    await page.route('**/api/auth/admin/users?*', route =>
        isLost ? route.abort() : route.fallback()
    )
    await openTeam(page, server)
    const user = newInvitedUser('Unsure')
    await page.getByTestId('invite-name').fill(user.name)
    await page.getByTestId('invite-email').fill(user.email)
    isLost = true
    await send(page).click()
    const unknown = page.getByRole('alert').filter({ hasText: 'it is not known if the invite' })
    await expect(unknown).toBeVisible()
    await expect(page.getByTestId('invite-email')).toHaveValue(user.email)

    isLost = false
    await page.getByTestId('invite-email').fill(newInvitedUser('Corrected').email)
    await send(page).click()
    await expect(page.getByTestId('invite-change-dropped')).toContainText(user.email)
    await expect(spoken(page, 'The link did not arrive here.')).toHaveCount(1)
    await expect(page.getByTestId('invite-email')).toHaveValue('')
    await expect(people(page)).toHaveCount(2)
    expect(count).toBe(1)
    await page.getByRole('button', { name: 'Make a new link', exact: true }).click()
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
    await page.getByTestId('invite-email').fill(newInvitedUser('Seatless').email)
    await send(page).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No seat is free.' })).toBeVisible()
    await expect(people(page)).toHaveCount(1)
    await skipSetupStep(page, TEAM)
    await expectSetupStep(page, WORKSPACE)
})

test('the refusal of a seat that was taken meanwhile names no guest', async ({
    page,
    startSecondServer,
}) => {
    const twoSeats = { FERROBASE_PKG_CORE_MAX_USERS: '2' }
    const server = await withSettings(twoSeats, () => startSecondServer())
    const invite = await holdInvite(page, 'request')
    await openTeam(page, server)
    await page.getByTestId('invite-email').fill(newInvitedUser('Late').email)
    // The step sees a free seat, so it sends the invite
    await send(page).press('Enter')
    await invite.arrived
    const beside = await openMembersBeside(page, server)
    await sendInvite(beside, newInvitedUser('First'))
    invite.release()
    const refusal = page.getByRole('alert').filter({ hasText: 'No seat is free' })
    await expect(refusal).toContainText('Settings → Members')
    await expect(refusal).not.toContainText('guest')
    await expect(send(page)).toBeFocused()
})

test('an admin invites only members', async ({ page, browser, startSecondServer }) => {
    const server = await startSecondServer()
    await openTeam(page, server)
    await role(page, 'Admin').click()
    const user = newInvitedUser('Second')
    await inviteFromSetup(page, user)
    const path = await shownInvitePath(page)

    const context = await browser.newContext()
    const admin = await context.newPage()
    // full load: the link of the invite, in a new browser context
    await admin.goto(`${server.url}${path}`)
    await acceptInvite(admin, user.name)
    await expect(appShell(admin)).toBeVisible()
    // full load: the start of an admin is the app, and no link of it leads to a step
    await admin.goto(`${server.url}/a/setup/core~team`)
    await expectSetupStep(admin, TEAM)
    await expect(role(admin, 'Member')).toBeChecked()
    await expect(admin.getByRole('radio')).toHaveCount(1)
    await inviteFromSetup(admin, newInvitedUser('Below'))
    await expect(admin.getByTestId('invite-link-url')).toBeVisible()
    await context.close()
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
