// An invite from the form of a manager to the first sign-in with the new password. `invite-links.spec.ts` covers the page of
// a link, and `org-invite-mail.test.ts` the mail: a spec cannot read a mail of the server (G27).
import type { Browser, Page } from '@playwright/test'
import { loseAnswerOf } from './changed-answers'
import { acceptInvite, newMemberOf } from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { reactStatesWith, readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import {
    createInvitedUser,
    expectSignedInAs,
    findMember,
    type InvitedUser,
    login,
    loginAs,
    newInvitedUser,
    openMembers,
    PHONE,
    sendInvite,
    shownInvitePath,
    signOut,
    TEST_COLLABORATOR_EMAIL,
} from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const status = (page: Page) => page.getByTestId('invite-link-status')

/** Opens the link of `path` in a browser where nobody is signed in, and gives the page to `check`. */
// full load: a person opens a link of a mail or a message in a browser of their own
async function withLink(browser: Browser, url: string, check: (page: Page) => Promise<void>) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto(url)
    await check(page)
    await context.close()
}

const isValid = (page: Page) => expect(page.getByTestId('password')).toBeVisible()
const isEnded = (page: Page) =>
    expect(page.getByText('This link is no longer valid', { exact: true })).toBeVisible()

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    // A phone has a sheet, which keeps its content until it is off the screen
    test(`the app forgets the link when its dialog closes, ${layout}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await login(page)
        await openMembers(page)
        await page.getByTestId('members-invite').click()
        await page.getByTestId('invite-email').fill(newInvitedUser('Forgotten').email)
        await page.getByTestId('invite-send').click()
        const token = (await shownInvitePath(page)).split('=')[1]
        expect(token.length).toBeGreaterThan(20)
        expect(await reactStatesWith(page, token)).toBeGreaterThan(0)

        await button(page, 'Done').click()
        await expect.poll(() => reactStatesWith(page, token)).toBe(0)
        await page.getByTestId('members-invite').click()
        await expect(page.getByTestId('invite-email')).toHaveValue('')
        await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
    })

    test(`an invited person joins and signs in again, ${layout}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await login(page)
        const { user, page: invited, close } = await createInvitedUser(page, 'Joins')
        await expectSignedInAs(invited, user.email)
        // The list of the manager follows the person: the state is not in a live row
        await expect(await findMember(page, user.email)).toContainText(user.name)
        await expect(await findMember(page, user.email)).not.toContainText('Invited')

        await signOut(invited)
        await loginAs(invited, user.email, user.password)
        await expectSignedInAs(invited, user.email)
        await close()
    })
}

test('the keys open the form and send it, and the errors show on the fields', async ({ page }) => {
    await login(page)
    await openMembers(page)
    await page.keyboard.press('i')
    const form = dialog(page, 'Invite a person')
    await expect(page.getByTestId('invite-name')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(form.getByText('Enter a valid email address', { exact: true })).toBeVisible()

    await page.getByTestId('invite-email').fill(TEST_COLLABORATOR_EMAIL)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(form.getByText('A person in the organization has this email')).toContainText(
        'open the person in Settings → Members to make a new link'
    )

    // Without a name, the list shows the email
    const user = newInvitedUser('Nameless')
    await page.getByTestId('invite-email').fill(user.email)
    await page.getByTestId('invite-email').press('Enter')
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await expect(page.getByTestId('invite-link-mailed')).toContainText(user.email)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, 'Invite')).toBeFocused()
    await expect(await findMember(page, user.email)).toContainText('Invited')
})

test('the link is only on the screen', async ({ page }) => {
    const lines = recordPage(page)
    await login(page)
    await openMembers(page)
    const path = await sendInvite(page, newInvitedUser('Secret'))
    const token = path.split('=')[1]
    expect(token.length).toBeGreaterThan(20)
    expect(JSON.stringify([await readableStores(page), lines, page.url()])).not.toContain(token)
})

test('a new link stops the old one, and a withdrawn invite has no link', async ({
    page,
    browser,
    server,
}) => {
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Rotated')
    const first = await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    const drawer = dialog(page, user.name)
    // The app does not keep the link
    await expect(status(page)).toContainText('An older link, if there is one, stops.')
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    const second = await shownInvitePath(page)
    expect(second).not.toBe(first)
    await withLink(browser, `${server.url}${first}`, isEnded)
    await withLink(browser, `${server.url}${second}`, isValid)

    await button(page, 'Withdraw invite').click()
    const confirm = dialog(page, 'Withdraw the invite')
    await expect(confirm).toContainText('stays in the list')
    await confirm.getByRole('button', { name: 'Withdraw', exact: true }).click()
    await expect(status(page)).toContainText('The invite is withdrawn.')
    await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
    await expect(button(page, 'Withdraw invite')).toHaveCount(0)
    await withLink(browser, `${server.url}${second}`, isEnded)
    await drawer.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(await findMember(page, user.email)).toBeVisible()
})

test('a new role stops the invite, and the next link gives the new role', async ({
    page,
    browser,
    server,
}) => {
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Moved')
    await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    const first = await shownInvitePath(page)

    const member = page.getByTestId('role-option-member')
    const guest = page.getByTestId('role-option-guest')
    await expect(member).toBeChecked()
    await guest.click()
    const confirm = dialog(page, 'Change the role')
    await expect(confirm).toContainText('The invite link that was sent stops at once.')
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirm).toHaveCount(0)
    await expect(guest).toBeFocused()
    await expect(member).toBeChecked()
    expect(await shownInvitePath(page)).toBe(first)
    await withLink(browser, `${server.url}${first}`, isValid)

    // The dialog gives the focus to Cancel, which the rest of a long press must not reach
    await guest.focus()
    await page.keyboard.down('Space')
    await page.keyboard.down('Space')
    await expect(confirm).toHaveCount(0)
    await page.keyboard.up('Space')
    await expect(confirm.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await confirm.getByRole('button', { name: /^Change role/ }).click()
    await expect(guest).toBeChecked()
    await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
    await expect(status(page)).toContainText('The link that was sent does not work now.')
    await withLink(browser, `${server.url}${first}`, isEnded)

    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    const second = await shownInvitePath(page)
    await withLink(browser, `${server.url}${second}`, async invited => {
        await acceptInvite(invited, user.name)
        await expectSignedInAs(invited, user.email)
    })
    // The accept changes no field of the live row, so the state comes with the next open of the drawer
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await (await findMember(page, user.email)).click()
    await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
    await expect(guest).toBeChecked()
})

test('a disable stops the invite, and the drawer asks for a new link after the enable', async ({
    page,
}) => {
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Paused')
    await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    await page.getByTestId('member-disable').click()
    const confirm = dialog(page, 'Disable the account')
    await expect(confirm).toContainText('The invite link that was sent stops at once.')
    await expect(confirm).toContainText('make a new link')
    await expect(confirm).not.toContainText('app passwords')
    await confirm.getByRole('button', { name: /^Disable/ }).click()
    await page.getByTestId('member-enable').click()
    await expect(page.getByTestId('member-disable')).toBeVisible()
    await expect(status(page)).toContainText('The link that was sent does not work now.')
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
})

// The accept changes no field of the live row then: the link had no mail, and the name stays the same
test('the drawer that opens knows that the person accepted', async ({ page, browser, server }) => {
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Same')
    await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    await button(page, 'Make a new link').click()
    const path = await shownInvitePath(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await withLink(browser, `${server.url}${path}`, async invited => {
        await acceptInvite(invited, user.name)
        await expectSignedInAs(invited, user.email)
    })
    await (await findMember(page, user.email)).click()
    await expect(dialog(page, user.name)).toContainText(user.email)
    await expect(page.getByTestId('invite-link-panel')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(await findMember(page, user.email)).not.toContainText('Invited')
})

test('a refusal of a new link shows why', async ({ page }) => {
    // The server refuses it when the role of the manager or of the person changed a moment before
    await page.route('**/api/auth/admin/users/*/invite', route =>
        route.fulfill({
            status: 403,
            json: { error: { code: 'forbidden', message: 'text of the server' } },
        })
    )
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Refused')
    await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    await button(page, 'Make a new link').click()
    const text = 'Your role does not permit an invite for this person.'
    await expect(page.getByTestId('toast-card')).toContainText(text)
    await button(page, 'Email a new link').click()
    await button(page, 'Send new link').click()
    await expect(dialog(page, 'Email a new link').getByText(text)).toBeVisible()
})

test('a new link goes to another address, and the account keeps its email', async ({
    page,
    browser,
    server,
}) => {
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Mailed')
    const first = await sendInvite(page, user)
    await (await findMember(page, user.email)).click()
    await button(page, 'Email a new link').click()
    const form = dialog(page, 'Email a new link')
    await expect(form).toContainText('An older link then stops.')
    await expect(page.getByTestId('invite-link-email')).toHaveValue(user.email)
    await expect(page.getByTestId('invite-link-email')).toBeFocused()
    await page.getByTestId('invite-link-email').fill('no address')
    await button(page, 'Send new link').click()
    await expect(form.getByText('Enter a valid email address', { exact: true })).toBeVisible()
    await page.getByTestId('invite-link-email').fill('home@example.com')
    await button(page, 'Send new link').click()
    await expect(form).toHaveCount(0)
    await expect(page.getByTestId('invite-link-mailed')).toContainText('home@example.com')
    await withLink(browser, `${server.url}${first}`, isEnded)
    await withLink(browser, `${server.url}${await shownInvitePath(page)}`, async invited => {
        await expect(invited.getByTestId('invite-account')).toHaveText(user.email)
    })
})

test('the link goes to the clipboard, and a browser that refuses it gives a message', async ({
    page,
    context,
}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await login(page)
    await openMembers(page)
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-email').fill(newInvitedUser('Copied').email)
    await page.getByTestId('invite-send').click()
    await button(page, 'Copy link').click()
    await expect(button(page, 'Copied')).toBeVisible()
    const link = (await page.getByTestId('invite-link-url').textContent()) ?? ''
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)

    // A new link is not copied yet
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).not.toHaveText(link)
    await page.evaluate(() => {
        navigator.clipboard.writeText = () => Promise.reject(new Error('refused'))
    })
    await button(page, 'Copy link').click()
    await expect(page.getByTestId('toast-card')).toContainText('The text was not copied.')
    await expect(button(page, 'Copy link')).toBeVisible()
})

/** The seed has three persons, so one seat is free. */
const FOUR_SEATS = { FERROBASE_PKG_CORE_MAX_USERS: '4' }

/** Holds the request that makes an invite, before it goes to the server. */
async function holdInvite(page: Page) {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    await page.route('**/api/auth/admin/users', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        arrived.resolve()
        await released.promise
        await route.continue()
    })
    return { arrived: arrived.promise, release: released.resolve }
}

test('the form stays while the invite goes out', async ({ page }) => {
    const invite = await holdInvite(page)
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Waits')
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-email').fill(user.email)
    await page.getByTestId('invite-send').click()
    await invite.arrived
    await expect(button(page, 'Cancel')).toBeDisabled()
    await page.keyboard.press('Escape')
    await button(page, 'Close').click()
    await expect(page.getByTestId('invite-email')).toHaveValue(user.email)
    invite.release()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
})

test('an invite whose answer nobody saw is in the list, with a way to a new link', async ({
    page,
}) => {
    const invite = await holdInvite(page)
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Unseen')
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-name').fill(user.name)
    await page.getByTestId('invite-email').fill(user.email)
    await page.getByTestId('invite-send').click()
    await invite.arrived
    await page.goBack()
    await expect(page.getByTestId('settings-index')).toBeVisible()
    const answer = page.waitForResponse(
        response => response.request().method() === 'POST' && response.url().endsWith('/users')
    )
    invite.release()
    expect((await answer).ok()).toBe(true)

    await openMembers(page)
    await expect(await findMember(page, user.email)).toContainText('Invited')
    await (await findMember(page, user.email)).click()
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
})

const INVITES = '**/api/auth/admin/users'
const STATES = '**/api/auth/admin/users?*'

/** The bodies of the requests that make an invite or a new link. A body with `sendMail` sends a mail. */
function watchInvites(page: Page) {
    const sent: { id?: string; sendMail?: boolean }[] = []
    page.on('request', request => {
        const { pathname } = new URL(request.url())
        const isInvite = /^\/api\/auth\/admin\/users(\/[^/]+\/invite)?$/.test(pathname)
        if (isInvite && request.method() === 'POST') sent.push(request.postDataJSON() ?? {})
    })
    return sent
}

async function fillInvite(page: Page, { name, email }: InvitedUser) {
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-name').fill(name)
    await page.getByTestId('invite-email').fill(email)
}

test('after a lost answer, the manager sees that the invite is made, and can make a new link', async ({
    page,
}) => {
    const sent = watchInvites(page)
    await loseAnswerOf(page, '/api/auth/admin/users')
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Unanswered')
    await fillInvite(page, user)
    await page.getByTestId('invite-send').click()
    await expect(dialog(page, 'Invite link')).toBeVisible()
    await expect(status(page)).toContainText(`The invite for ${user.name} is made`)
    await expect(status(page)).toContainText('The link in the mail then stops.')
    expect(sent).toHaveLength(1)

    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    // The manager did not ask for a second mail
    expect(sent.filter(({ sendMail }) => sendMail)).toHaveLength(1)
    // Nothing in the form changed
    await expect(page.getByTestId('invite-change-dropped')).toHaveCount(0)
    await button(page, 'Done').click()
    await expect(await findMember(page, user.email)).toContainText('Invited')
})

/**
 * Sends an invite whose answer gets lost, and the read after it too: nobody knows then if the invite is made. The next
 * requests get their answers.
 */
async function inviteUnknown(page: Page, user: InvitedUser) {
    let isLost = false
    await page.route(STATES, route => (isLost ? route.abort() : route.fallback()))
    await page.route(INVITES, async route => {
        if (!isLost) return route.fallback()
        await route.fetch()
        await route.abort()
    })
    await login(page)
    await openMembers(page)
    await fillInvite(page, user)
    isLost = true
    await page.getByTestId('invite-send').click()
    const form = dialog(page, 'Invite a person')
    await expect(form.getByRole('alert')).toContainText('it is not known if the invite is made')
    isLost = false
    await expect(page.getByTestId('invite-send')).toBeEnabled()
}

const droppedChange = (page: Page) => page.getByTestId('invite-change-dropped')

test('a corrected address after a lost answer makes no second person, and the app says so', async ({
    page,
}) => {
    const sent = watchInvites(page)
    const user = newInvitedUser('Unsure')
    const corrected = newInvitedUser('Corrected')
    await inviteUnknown(page, user)
    await page.getByTestId('invite-email').fill(corrected.email)
    await page.getByTestId('invite-send').click()
    await expect(droppedChange(page)).toContainText(
        `The first try made the invite, for ${user.email} as Member. Your change was not used.`
    )
    // A withdrawn person stays in the list and keeps the seat
    await expect(droppedChange(page)).toContainText(
        'If the address is wrong, remove this person in Settings → Members and invite the right person.'
    )
    await expect(status(page)).toContainText(`The invite for ${user.name} is made`)
    expect(new Set(sent.map(({ id }) => id)).size).toBe(1)

    // The text is about the invite, so it goes away with the invite
    await button(page, 'Withdraw invite').click()
    await button(page, 'Withdraw').click()
    await expect(status(page)).toContainText('The invite is withdrawn.')
    await expect(droppedChange(page)).toHaveCount(0)
    await button(page, 'Done').click()
    await expect(await findMember(page, user.email)).toHaveCount(1)
    await expect(await findMember(page, corrected.email)).toHaveCount(0)
    await expect(page.getByText('No member found', { exact: true })).toBeVisible()
})

test('a corrected role after a lost answer is not used, and the app says so', async ({ page }) => {
    const user = newInvitedUser('Promoted')
    await inviteUnknown(page, user)
    await page.getByRole('radio', { name: 'Guest', exact: true }).click()
    await page.getByTestId('invite-send').click()
    await expect(droppedChange(page)).toContainText(
        `for ${user.email} as Member. Your change was not used.`
    )
    await expect(droppedChange(page)).toContainText('You can change the role there too.')
    await button(page, 'Done').click()
    await expect(await findMember(page, user.email)).toContainText('Member')
})

test('when the server refuses the look for an invite, the form shows why', async ({ page }) => {
    let isLost = false
    // The role of the manager changed a moment before
    const error = { code: 'forbidden', message: 'your role cannot see the persons' }
    await page.route(STATES, route =>
        isLost ? route.fulfill({ status: 403, json: { error } }) : route.fallback()
    )
    await loseAnswerOf(page, '/api/auth/admin/users')
    await login(page)
    await openMembers(page)
    await fillInvite(page, newInvitedUser('Demoted'))
    isLost = true
    await page.getByTestId('invite-send').click()
    const form = dialog(page, 'Invite a person')
    await expect(form.getByRole('alert')).toContainText('Your role cannot see the persons')
})

test('a refusal of the second try can come from the invite of the first one', async ({ page }) => {
    let presses = 0
    await page.route(INVITES, async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        presses += 1
        if (presses === 1) return route.abort()
        // The first request comes to the server now, and takes the last seat
        await route.fetch()
        const error = { code: 'seat_refused', message: 'No seat is free.' }
        return route.fulfill({ status: 409, json: { error } })
    })
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Overtaken')
    await fillInvite(page, user)
    await page.getByTestId('invite-send').click()
    const form = dialog(page, 'Invite a person')
    await expect(form.getByRole('alert')).toContainText('was not made a moment ago')
    await page.getByTestId('invite-send').click()
    await expect(status(page)).toContainText(`The invite for ${user.name} is made`)
})

test('an invite that did not reach the server goes out with the next press', async ({ page }) => {
    let isLost = true
    await page.route(INVITES, route => (isLost ? route.abort() : route.fallback()))
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Unsent')
    await fillInvite(page, user)
    await page.getByTestId('invite-send').click()
    const form = dialog(page, 'Invite a person')
    await expect(form.getByRole('alert')).toContainText('was not made a moment ago')
    isLost = false
    await page.getByTestId('invite-send').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await button(page, 'Done').click()
    await expect(await findMember(page, user.email)).toHaveCount(1)
})

test('an admin gives only the roles below its own', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await openMembers(page)
    await page.getByTestId('members-invite').click()
    await expect(page.getByRole('radio', { name: 'Member', exact: true })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Guest', exact: true })).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(2)
})

test('the server refuses the seat that another manager took, and the form tells what to do', async ({
    browser,
    startSecondServer,
}) => {
    const server = await withSettings(FOUR_SEATS, () => startSecondServer())
    const context = await browser.newContext({ baseURL: server.url })
    const page = await context.newPage()
    const invite = await holdInvite(page)
    await login(page)
    await openMembers(page)
    const user = newInvitedUser('Late')
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-email').fill(user.email)
    // The form sees a free seat, so it sends the invite
    await page.getByTestId('invite-send').click()
    await invite.arrived
    await newMemberOf(server)
    invite.release()
    const form = dialog(page, 'Invite a person')
    await expect(form).toContainText(
        'No seat is free: 4 of 4 are in use. To free a seat, disable or remove a person. A guest uses no seat.'
    )
    await expect(page.getByTestId('invite-email')).toHaveValue(user.email)

    // The way out that the text gives
    await page.getByRole('radio', { name: 'Guest', exact: true }).click()
    await page.getByTestId('invite-send').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await button(page, 'Done').click()
    await expect(await findMember(page, user.email)).toContainText('Guest')
    await context.close()
})

test('with no free seat, only a guest gets an invite', async ({ browser, startSecondServer }) => {
    const server = await withSettings(FOUR_SEATS, () => startSecondServer())
    const context = await browser.newContext({ baseURL: server.url })
    const page = await context.newPage()
    await login(page)
    await openMembers(page)
    await expect(await findMember(page, 'admin@tinycld.org')).toBeVisible()
    await expect(page.getByTestId('members-limit-reached')).toHaveCount(0)
    await page.getByTestId('members-invite').click()
    await expect(page.getByRole('radio', { name: 'Member', exact: true })).toBeChecked()
    await newMemberOf(server)
    // Another person took the seat while the form was open
    await expect(page.getByRole('radio', { name: 'Member', exact: true })).toBeDisabled()
    await page.getByTestId('invite-email').fill(newInvitedUser('Seatless').email)
    await page.getByTestId('invite-send').click()
    await expect(page.getByText('No seat is free. You can invite a guest.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('members-limit-reached')).toContainText(
        'User limit reached (4 of 4)'
    )

    await page.getByTestId('members-invite').click()
    await expect(page.getByRole('radio', { name: 'Guest', exact: true })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Admin', exact: true })).toBeDisabled()
    const guest = newInvitedUser('Guest')
    await page.getByTestId('invite-email').fill(guest.email)
    await page.getByTestId('invite-send').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await button(page, 'Done').click()
    await expect(await findMember(page, guest.email)).toContainText('Guest')
    await context.close()
})
