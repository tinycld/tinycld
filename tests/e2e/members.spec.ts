// The list of the members. `invite-flow.spec.ts` covers the invites, and `use-members.test.ts` the order and the states.
import type { Page } from '@playwright/test'
import { disableUser, inviteAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    findMember,
    login,
    loginAs,
    memberRow,
    memberSearch,
    openMembers,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
    TEST_USER_EMAIL,
} from './helpers'

const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`an owner finds a member and opens it, ${layout}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await login(page)
        await openMembers(page)
        // The other tests search first, so only this line sees a list that shows nothing without a search
        await expect(page.getByTestId(/^member-row-/).first()).toBeVisible()
        const own = await findMember(page, TEST_USER_EMAIL)
        await expect(own).toContainText('(you)')
        await expect(own).toContainText('Owner')

        await memberSearch(page).fill('nobody at all')
        await expect(page.getByText('No member found', { exact: true })).toBeVisible()
        // By name, and the search does not look at the case
        await memberSearch(page).fill(TEST_COLLABORATOR_NAME.toUpperCase())
        const collaborator = memberRow(page, TEST_COLLABORATOR_EMAIL)
        await expect(collaborator).toContainText('Member')
        await expect(own).toHaveCount(0)
        await expect(memberSearch(page)).toBeFocused()
        // The name is beside the avatar, and a screen reader must say it one time
        await expect(collaborator.getByRole('img', { name: /./ })).toHaveCount(0)

        await collaborator.press('Enter')
        const drawer = dialog(page, TEST_COLLABORATOR_NAME)
        await expect(drawer).toContainText(TEST_COLLABORATOR_EMAIL)
        await expect(drawer.getByRole('img', { name: TEST_COLLABORATOR_NAME })).toHaveCount(0)
        await expect(drawer).toContainText('Member')
        // This person has a password, so there is no invite
        await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(drawer).toHaveCount(0)
        await expect(collaborator).toBeFocused()
    })
}

test('the open list shows what another manager does', async ({ page, server, newMember }) => {
    await login(page)
    await openMembers(page)
    const { email } = await inviteAsOwner(server, 'guest')
    const invited = await findMember(page, email)
    await expect(invited).toContainText('Invited')
    await expect(invited).toContainText('Guest')

    const member = await newMember()
    const joined = await findMember(page, member.email)
    await expect(joined).toBeVisible()
    await expect(joined).not.toContainText('Invited')
    await disableUser(server, member.id)
    await expect(joined).toContainText('Disabled')
})

test('an admin sees the invite of another admin, with no action on it', async ({
    page,
    server,
    newMember,
}) => {
    const { email: invited } = await inviteAsOwner(server, 'admin')
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await openMembers(page)
    const row = await findMember(page, invited)
    await expect(row).toContainText('Invited')
    await row.click()
    await expect(page.getByRole('dialog')).toContainText(invited)
    await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
})

test('without the states, the list says so and guesses nothing', async ({ page, server }) => {
    const { email } = await inviteAsOwner(server, 'member')
    let isRefused = true
    await page.route('**/api/auth/admin/users?*', route =>
        isRefused ? route.abort() : route.fallback()
    )
    // So low that the rows do not fit: the list must not scroll to keep them in place when the message comes above them
    await page.setViewportSize({ width: 390, height: 480 })
    await login(page)
    await openMembers(page)
    const failure = page.getByTestId('member-states-failure')
    await expect(failure.getByRole('alert')).toContainText('did not load')
    await expect(failure).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('members-invite')).toBeInViewport({ ratio: 1 })
    const row = await findMember(page, email)
    await expect(row).toBeVisible()
    await expect(row).not.toContainText('Invited')
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(row).toContainText('Invited')
    await expect(failure).toHaveCount(0)
})

test('after an update that failed, the list keeps the states and says that they can be old', async ({
    page,
    server,
}) => {
    const { email } = await inviteAsOwner(server, 'member')
    let isRefused = false
    await page.route('**/api/auth/admin/users?*', route =>
        isRefused ? route.abort() : route.fallback()
    )
    await login(page)
    await openMembers(page)
    const row = await findMember(page, email)
    await expect(row).toContainText('Invited')
    isRefused = true
    // The new row starts the update
    await inviteAsOwner(server, 'guest')
    const failure = page.getByTestId('member-states-failure')
    await expect(failure.getByRole('alert')).toContainText('can be out of date')
    await expect(row).toContainText('Invited')
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(failure).toHaveCount(0)
})

for (const role of ['member', 'guest'] as const) {
    test(`a ${role} does not open the members at their address`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        await loginAs(page, email, password, { startAt: '/a/settings/members' })
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(page.getByTestId('members-invite')).toHaveCount(0)
        await expect(page.getByRole('button', { name: TEST_COLLABORATOR_NAME })).toHaveCount(0)
    })
}
