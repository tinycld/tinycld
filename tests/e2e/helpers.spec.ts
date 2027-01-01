import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import type { Page } from '@playwright/test'
import {
    endSessionsOf,
    inviteAsOwner,
    newMemberOf,
    newUserId,
    ownerOf,
    withMailLimitText,
} from './harness/accounts'
import { expect, test } from './harness/test'
import {
    isPackageLinked,
    login,
    loginAs,
    navigateToPackage,
    newInvitedUser,
    openMembers,
    openSettings,
    openUserMenu,
    PHONE,
    sendInvite,
    shellUser,
    signInAsCollaborator,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

/** The role that the server gives to the user of the next sign-in. */
async function roleAtSignIn(page: Page): Promise<string> {
    const answered = page.waitForResponse('**/api/auth/sign-in')
    return (await (await answered).json()).user.role
}

test('each new member has an account of its own, also when a test makes them at one time', async ({
    page,
    newMember,
}) => {
    const [first, second] = await Promise.all([newMember(), newMember()])
    expect(first.email).not.toBe(second.email)
    expect(first.id).not.toBe(second.id)

    const role = roleAtSignIn(page)
    await loginAs(page, first.email, first.password)
    expect(await role).toBe('member')
    await expect(shellUser(page)).toHaveText(first.email)
    await signOut(page)
    await signInWith(page, second.email, second.password)
    await expect(shellUser(page)).toHaveText(second.email)
})

for (const role of ['admin', 'guest'] as const) {
    test(`a new user can have the role ${role}`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        const given = roleAtSignIn(page)
        await loginAs(page, email, password)
        expect(await given).toBe(role)
    })
}

test('`navigateToPackage` opens the page of a package', async ({ page }) => {
    await login(page)
    await navigateToPackage(page, 'notestub')
    await expect(page.getByTestId('notestub-landing')).toBeVisible()
})

test('a second user has a browser of its own, and a new member signs nobody in', async ({
    page,
    newMember,
}) => {
    await login(page)
    const collaborator = await signInAsCollaborator(page)
    await expect(shellUser(collaborator.page)).toHaveText(TEST_COLLABORATOR_EMAIL)
    await newMember()

    // The reload reads the session again: it shows who the browser has, and not who the page had
    await page.reload()
    await expect(shellUser(page)).toHaveText(TEST_USER_EMAIL)
    await collaborator.page.reload()
    await expect(shellUser(collaborator.page)).toHaveText(TEST_COLLABORATOR_EMAIL)

    await collaborator.close()
    expect(collaborator.page.isClosed()).toBe(true)
    await page.reload()
    await expect(shellUser(page)).toHaveText(TEST_USER_EMAIL)
})

test('one server takes more invites than its limit for one address, with one session of the owner', async ({
    startSecondServer,
}) => {
    // A server of its own, so that no other spec changes the sessions of the owner
    const server = await startSecondServer()
    const { listSessions } = await ownerOf(server)
    const before = (await listSessions()).length
    for (let count = 0; count < 31; count++) await inviteAsOwner(server, 'member')
    expect((await listSessions()).length).toBe(before)
})

test('the server still limits a client that names no address, and a page has its own', async ({
    browser,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    // The default `fetch`, so no header of the harness: the server sees the address of this machine
    const owner = createAuth({ url, storage: memoryStorage(), plainStorage: memoryStorage() })
    await owner.signIn(TEST_USER_EMAIL, TEST_USER_PASSWORD)
    // raw write: the test is of the limit of the server for a client that names no address, and a page names one
    const invite = () => {
        const id = newUserId()
        return owner.admin.invite({ id, email: `${id}@example.com`, role: 'member' })
    }
    for (let count = 0; count < 30; count++) await invite()
    await expect(invite()).rejects.toMatchObject({ code: 'rate_limited' })

    const context = await browser.newContext({ baseURL: url })
    const page = await context.newPage()
    await login(page)
    await openMembers(page)
    await sendInvite(page, newInvitedUser('Unlimited'))
    await context.close()
})

test('a call after the end of the session of the owner makes a new one', async ({
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { id } = await newMemberOf(server)
    // As a page that ends the session: the client of the helper does not know it
    const auth = await ownerOf(server)
    const current = (await auth.listSessions()).find(session => session.current)
    await auth.endSession(current?.id ?? '')
    await endSessionsOf(server, id)
})

test('the limit of the server on mails gives an error that names the ways out', async () => {
    // Node does not load the module that has `FerrobaseError`
    const refusal = (code: string, message: string) => Object.assign(new Error(message), { code })
    const refused = refusal('rate_limited', 'too many attempts; try again in 896 seconds')
    const error = await withMailLimitText(() => Promise.reject(refused)).catch(reason => reason)
    expect(error.message).toContain('30 requests in 15 minutes from one client address')
    expect(error.message).toContain('3 in an hour for one email address')
    expect(error.message).toContain("test.use({ seedEnv: 'test-<word>' })")
    expect(error.message).toContain('startSecondServer()')
    expect(error.message).toContain('try again in 896 seconds')
    expect(error.cause).toBe(refused)

    const other = refusal('not_allowed', 'the role is not below your own')
    await expect(withMailLimitText(() => Promise.reject(other))).rejects.toBe(other)
})

test('the helpers find the layout of a new width', async ({ page }) => {
    const wide = page.viewportSize() ?? { width: 1280, height: 720 }
    await login(page)
    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await page.getByLabel('Close menu').click()
    await expect(page.getByTestId('more-drawer')).toHaveCount(0)
    await page.setViewportSize(wide)
    await openSettings(page)
    await openUserMenu(page)
})

test('a package is linked when its directory has a manifest', () => {
    expect(isPackageLinked('core')).toBe(true)
    expect(isPackageLinked('nosuchpackage')).toBe(false)
})
