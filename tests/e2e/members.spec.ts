// The list of the members. `invite-flow.spec.ts` covers the invites, and `use-members.test.ts` the order and the states.
import type { Page } from '@playwright/test'
import { disableUser, inviteAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openMembers,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
    TEST_USER_EMAIL,
} from './helpers'

const row = (page: Page, email: string) => page.getByTestId(`member-row-${email}`)
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const search = (page: Page) => page.getByRole('textbox', { name: 'Search members', exact: true })

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`an owner finds a member and opens it, ${layout}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await login(page)
        await openMembers(page)
        await expect(row(page, TEST_USER_EMAIL)).toContainText('(you)')
        await expect(row(page, TEST_USER_EMAIL)).toContainText('Owner')

        await search(page).fill('nobody at all')
        await expect(page.getByText('No member found', { exact: true })).toBeVisible()
        await search(page).fill(TEST_COLLABORATOR_NAME.toUpperCase())
        await expect(row(page, TEST_COLLABORATOR_EMAIL)).toContainText('Member')
        await expect(row(page, TEST_USER_EMAIL)).toHaveCount(0)
        await expect(search(page)).toBeFocused()
        // The name is beside the avatar, and a screen reader must say it one time
        const pictures = row(page, TEST_COLLABORATOR_EMAIL).getByRole('img', { name: /./ })
        await expect(pictures).toHaveCount(0)

        await row(page, TEST_COLLABORATOR_EMAIL).press('Enter')
        const drawer = dialog(page, TEST_COLLABORATOR_NAME)
        await expect(drawer).toContainText(TEST_COLLABORATOR_EMAIL)
        await expect(drawer.getByRole('img', { name: TEST_COLLABORATOR_NAME })).toHaveCount(0)
        await expect(drawer).toContainText('Member')
        // This person has a password, so there is no invite
        await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(drawer).toHaveCount(0)
        await expect(row(page, TEST_COLLABORATOR_EMAIL)).toBeFocused()
    })
}

test('the open list shows what another manager does', async ({ page, server, newMember }) => {
    await login(page)
    await openMembers(page)
    const { email } = await inviteAsOwner(server, 'guest')
    await search(page).fill(email)
    await expect(row(page, email)).toContainText('Invited')
    await expect(row(page, email)).toContainText('Guest')

    const member = await newMember()
    await search(page).fill(member.email)
    await expect(row(page, member.email)).toBeVisible()
    await expect(row(page, member.email)).not.toContainText('Invited')
    await disableUser(server, member.id)
    await expect(row(page, member.email)).toContainText('Disabled')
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
    await search(page).fill(invited)
    await expect(row(page, invited)).toContainText('Invited')
    await row(page, invited).click()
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
    await search(page).fill(email)
    await expect(row(page, email)).toBeVisible()
    await expect(row(page, email)).not.toContainText('Invited')
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(row(page, email)).toContainText('Invited')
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
    await search(page).fill(email)
    await expect(row(page, email)).toContainText('Invited')
    isRefused = true
    // The new row starts the update
    await inviteAsOwner(server, 'guest')
    const failure = page.getByTestId('member-states-failure')
    await expect(failure.getByRole('alert')).toContainText('can be out of date')
    await expect(row(page, email)).toContainText('Invited')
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
