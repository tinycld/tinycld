import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import { acceptInvite, NEW_PASSWORD } from './harness/accounts'

const PACKAGES_DIR = resolve(import.meta.dirname, '../../packages')

/** True when this app has the package. For a spec of a feature that uses an optional peer: `test.skip(!isPackageLinked(…))`. */
export const isPackageLinked = (name: string): boolean =>
    existsSync(resolve(PACKAGES_DIR, name, 'manifest.ts'))

// The accounts of `packages/core/seed.ts`
export const TEST_USER_EMAIL = 'user@tinycld.org'
export const TEST_USER_USERNAME = 'tester'
export const TEST_USER_PASSWORD = 'TestUser1234!'
export const TEST_USER_NAME = 'Test User'
export const TEST_COLLABORATOR_EMAIL = 'collaborator@tinycld.org'
export const TEST_COLLABORATOR_USERNAME = 'collaborator'
export const TEST_COLLABORATOR_NAME = 'Collaborator Tester'
export const TEST_COLLABORATOR_PASSWORD = 'TestUser1234!'

/** The viewport of a spec that covers the layout of a phone. */
export const PHONE = { width: 390, height: 844 }

/**
 * Takes the live connection of `page` away and gives it back, as a loss of the network does for the one socket of the
 * app. Call it before the page loads. `end` returns when the app has opened a new socket, which is not yet a connection:
 * the sign-in of the socket and the sync of each document come after, so a spec waits for what shows them. The app
 * waits longer after each try that fails, so a spec must call `end` before it expects anything of the server.
 */
export async function realtimeOutage(page: Page) {
    let isCut = false
    let closeOpen = () => {}
    let tellConnected = () => {}
    await page.routeWebSocket('**/ws', socket => {
        if (isCut) {
            socket.close({ code: 1001, reason: 'outage' })
            return
        }
        // With no handler for the messages, Playwright passes each frame on, text and binary
        const server = socket.connectToServer()
        closeOpen = () => {
            // Both: a close of the server side alone does not reach the page. The browser closes the server side, and it
            // refuses a code of the server such as 1001
            server.close({ code: 1000, reason: 'outage' })
            socket.close({ code: 1001, reason: 'outage' })
        }
        tellConnected()
    })
    return {
        begin(): void {
            isCut = true
            closeOpen()
        },
        end(): Promise<void> {
            const connected = new Promise<void>(resolve => {
                tellConnected = resolve
            })
            isCut = false
            return connected
        },
    }
}

/**
 * The size that the layout gives to an element. Not `boundingBox`: while a sheet comes in, the rounding of its position
 * makes a button of 44 px measure 43.99998 px in some frames.
 */
export async function layoutSizeOf(target: Locator): Promise<{ width: number; height: number }> {
    await expect(target).toBeVisible()
    return target.evaluate(element => {
        const { width, height } = getComputedStyle(element)
        return { width: Number.parseFloat(width), height: Number.parseFloat(height) }
    })
}

/**
 * A button is 44 px high for a finger, at each width. The spec sets `hasTouch: true`: the size follows the pointer. The
 * check is soft, so that one run names each small button.
 */
export async function expectTouchSize(target: Locator): Promise<void> {
    const { height } = await layoutSizeOf(target)
    expect.soft(height, String(target)).toBeGreaterThanOrEqual(44)
}

/** The app after a sign-in: `nav-home` is of the wide layout, `nav-more` of the phone. */
export const appShell = (page: Page): Locator =>
    page.getByTestId('nav-home').or(page.getByTestId('nav-more')).first()

/**
 * The start page of the specs of core. Not `/`: the start of the app opens the first package, and an e2e run has the
 * fixture packages. A spec of the start itself gives `startAt: '/'`.
 */
export const SETTINGS_PATH = '/a/settings'

interface SignInOptions {
    /** The page to open. The sign-in form shows in its place. The default is the settings page. */
    startAt?: string
    /** What must be on the screen after the sign-in. The default is the shell, which a page of the setup does not have. */
    landed?: Locator
}

/** Fills the sign-in form that is on the screen and sends it. It does not wait for the answer. */
export async function signInWith(page: Page, identifier: string, password: string): Promise<void> {
    await page.getByTestId('identifier').fill(identifier)
    await page.getByTestId('login-password').fill(password)
    await page.getByTestId('login-submit').click()
}

export async function loginAs(
    page: Page,
    email: string,
    password: string,
    { startAt = SETTINGS_PATH, landed = appShell(page) }: SignInOptions = {}
): Promise<void> {
    // full load: the first load of the sign-in, at the address that the caller gives
    await page.goto(startAt)
    await signInWith(page, email, password)
    await expect(landed).toBeVisible()
}

/** Signs in as the owner of the seed. */
export const login = (page: Page, options?: SignInOptions): Promise<void> =>
    loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, options)

/**
 * A second person at the same time: the seeded member, in a browser of their own. `page` keeps its user. The specs of a
 * worker share this account, so a test that changes the account itself makes one with `newMember`.
 */
export async function signInAsCollaborator(page: Page, options: SignInOptions = {}) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    const context = await browser.newContext()
    const collaboratorPage = await context.newPage()
    const user = { email: TEST_COLLABORATOR_EMAIL, password: TEST_COLLABORATOR_PASSWORD }
    await loginAs(collaboratorPage, user.email, user.password, options)
    return { page: collaboratorPage, user, close: () => context.close() }
}

/** Makes this browser one that nobody signed in with. The next step of the spec must load a page. */
export async function clearSession(page: Page): Promise<void> {
    await page.context().clearCookies()
    await page.evaluate(() => localStorage.clear())
}

// `breakpointFor` of core draws the phone layout below this width. Node cannot load that file.
const TABLET_WIDTH = 768

/**
 * Says if the page has the phone layout, and waits for the layout of the present width: after `setViewportSize` the app
 * shows the old one for a moment.
 */
async function isPhone(page: Page): Promise<boolean> {
    const isNarrow = (await page.evaluate(() => window.innerWidth)) < TABLET_WIDTH
    await expect(page.getByTestId(isNarrow ? 'nav-more' : 'nav-home')).toBeVisible()
    return isNarrow
}

/** Opens the menu of the user: the User menu of the wide layout, or the More drawer of the phone. */
export async function openUserMenu(page: Page): Promise<void> {
    await expect(appShell(page)).toBeVisible()
    if (await isPhone(page)) {
        await page.getByTestId('nav-more').click()
        await expect(page.getByTestId('more-drawer')).toBeVisible()
        return
    }
    await page.getByLabel('User menu', { exact: true }).click()
    await expect(page.getByRole('menu')).toBeVisible()
}

/** Signs out as a user does, and waits for the sign-in form. */
export async function signOut(page: Page): Promise<void> {
    await openUserMenu(page)
    // In the menu only: a page can have a "Sign out" of its own, for another device
    const menu = page.getByRole('menu').or(page.getByTestId('more-drawer'))
    await menu.getByText('Sign out', { exact: true }).click()
    await expect(page.getByTestId('identifier')).toBeVisible()
}

/** The email of the signed-in user, on the settings page. */
export const shellUser = (page: Page): Locator => page.getByTestId('shell-user')

/**
 * Checks who is signed in, from any page of the app: it opens the settings. A page that came to the app without
 * `loginAs`, as after an invite or a change of the server, shows the first package.
 */
export async function expectSignedInAs(page: Page, email: string): Promise<void> {
    await openSettings(page)
    await expect(shellUser(page)).toHaveText(email)
}

/** The frame while a page of this package shows. The address changes before the page does, so wait for this. */
export const packageScreen = (page: Page, name: string): Locator =>
    page.getByTestId(`pkg-active-${name}`)

/** Opens a package from the rail, or from the tab bar of a phone. It works only after the sign-in. */
export async function navigateToPackage(
    page: Page,
    name: string,
    { waitFor }: { waitFor?: Locator } = {}
): Promise<void> {
    await expect(appShell(page)).toBeVisible()
    const link = page.getByTestId(`nav-${name}`)
    // A phone has place for some of the packages only. The others are in the More drawer.
    if ((await isPhone(page)) && !(await link.isVisible())) await openUserMenu(page)
    await link.click()
    await expect(packageScreen(page, name)).toBeVisible()
    if (waitFor) await expect(waitFor).toBeVisible()
}

/** Opens the settings page from the rail, or from the More drawer of a phone. */
export async function openSettings(page: Page): Promise<void> {
    await expect(appShell(page)).toBeVisible()
    if (await isPhone(page)) {
        await openUserMenu(page)
        await page.getByTestId('more-drawer').getByText('Settings', { exact: true }).click()
    } else {
        await page.getByTestId('nav-settings').click()
    }
    await expect(page.getByTestId('settings-index')).toBeVisible()
}

/**
 * A link of the settings page by its label. A package can give its screen the same label as core, so the test id tells
 * whose it is. By role: a group can have the same text as a link.
 */
export const settingsLink = (page: Page, label: string, pkg = 'core') =>
    page
        .getByTestId('settings-index')
        .getByTestId(
            pkg === 'core'
                ? /^settings-link-/
                : new RegExp(`^settings-(account|org|system)-${pkg}-`)
        )
        .and(page.getByRole('link', { name: label, exact: true }))

/** Opens one settings screen by its label. For a screen of a package, give the name of the package too. */
export async function openSettingsItem(page: Page, label: string, pkg = 'core'): Promise<void> {
    await openSettings(page)
    await settingsLink(page, label, pkg).click()
}

/** Opens the screen with the password, the second factor, the signed-in devices and the app passwords of the own account. */
export async function openAccountSecurity(page: Page): Promise<void> {
    await openSettingsItem(page, 'Security')
    await expect(page.getByTestId('change-password')).toBeVisible()
}

/** The link to a help topic of core. By address, because a package can have a topic with the same title. */
export const helpTopicLink = (page: Page, id: string) =>
    page.getByTestId('help-topics').locator(`a[href$="/a/help/core/${id}"]`)

/** Opens the list of members. Only an owner or an admin gets it. */
export async function openMembers(page: Page): Promise<void> {
    await openSettingsItem(page, 'Members')
    await expect(page.getByTestId('members-invite')).toBeVisible()
}

/**
 * The row of a person in the open list, which draws only the rows on the screen. Take it from `findMember`, and use this
 * one only when the search for the person is still in its field.
 */
export const memberRow = (page: Page, email: string): Locator =>
    page.getByTestId(`member-row-${email}`)

export const memberSearch = (page: Page): Locator =>
    page.getByRole('textbox', { name: 'Search members', exact: true })

/** Searches for the person in the open list, and gives the row. The other specs add persons, so a row can be far down. */
export async function findMember(page: Page, email: string): Promise<Locator> {
    await memberSearch(page).fill(email)
    return memberRow(page, email)
}

export interface InvitedUser {
    name: string
    email: string
    password: string
}

/** The values of a person whom nobody invited yet. `label` names the person in a list. */
export const newInvitedUser = (label: string): InvitedUser => ({
    name: `${label} Person`,
    email: `${label.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`,
    password: NEW_PASSWORD,
})

/** The path of the page of the app for the link on the screen. */
export async function shownInvitePath(page: Page): Promise<string> {
    // Not `innerText`: it is empty while the dialog fades in
    const link = await page.getByTestId('invite-link-url').textContent()
    return `/a/accept-invite${new URL(link ?? '').hash}`
}

/** Invites a member with the form of the open list of members. It gives the path of the link, and closes the dialog. */
export async function sendInvite(page: Page, { name, email }: InvitedUser): Promise<string> {
    await page.getByTestId('members-invite').click()
    await page.getByTestId('invite-name').fill(name)
    await page.getByTestId('invite-email').fill(email)
    await page.getByTestId('invite-send').click()
    const path = await shownInvitePath(page)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
    return path
}

/**
 * A new member who came through the screens: `page`, with an owner or an admin on it, invites, and the member accepts in a
 * browser of their own. Only for a spec of the invite. Another spec takes the fixture `newMember`, which is faster.
 */
export async function createInvitedUser(page: Page, label: string) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    const user = newInvitedUser(label)
    await openMembers(page)
    const path = await sendInvite(page, user)
    const context = await browser.newContext()
    const invitedPage = await context.newPage()
    // full load: the invited person opens the link in a browser of their own
    await invitedPage.goto(path)
    await acceptInvite(invitedPage, user.name)
    await expect(appShell(invitedPage)).toBeVisible()
    return { user, page: invitedPage, close: () => context.close() }
}

/** Clicks an item of the sidebar of the package on the screen. On a phone, open the sidebar first. */
export async function clickSidebarItem(page: Page, label: string): Promise<void> {
    await page.getByTestId('package-sidebar-mounted').getByText(label, { exact: true }).click()
}
