import { expect, type Locator, type Page } from '@playwright/test'

// The accounts of `packages/core/seed.ts`
export const TEST_USER_EMAIL = 'user@tinycld.org'
export const TEST_USER_USERNAME = 'tester'
export const TEST_USER_PASSWORD = 'TestUser1234!'
export const TEST_USER_NAME = 'Test User'
export const TEST_COLLABORATOR_EMAIL = 'collaborator@tinycld.org'
export const TEST_COLLABORATOR_PASSWORD = 'TestUser1234!'

/** The viewport of a spec that covers the layout of a phone. */
export const PHONE = { width: 390, height: 844 }

/** The app after a sign-in: `nav-home` is of the wide layout, `nav-more` of the phone. */
export const appShell = (page: Page): Locator =>
    page.getByTestId('nav-home').or(page.getByTestId('nav-more')).first()

interface SignInOptions {
    /** The page to open. The sign-in form shows in its place. */
    startAt?: string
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
    { startAt = '/' }: SignInOptions = {}
): Promise<void> {
    await page.goto(startAt)
    await signInWith(page, email, password)
    await expect(appShell(page)).toBeVisible()
}

/** Signs in as the owner of the seed. `landed` is what must be on the screen then; the default is the shell. */
export async function login(
    page: Page,
    { landed, ...options }: SignInOptions & { landed?: Locator } = {}
): Promise<void> {
    await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, options)
    if (landed) await expect(landed).toBeVisible()
}

/** Makes this browser one that nobody signed in with. The next step of the spec must load a page. */
export async function clearSession(page: Page): Promise<void> {
    await page.context().clearCookies()
    await page.evaluate(() => localStorage.clear())
}

const isPhone = (page: Page) => page.getByTestId('nav-more').isVisible()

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
    await page.getByText('Sign out', { exact: true }).click()
    await expect(page.getByTestId('identifier')).toBeVisible()
}

/** The email of the signed-in user, on the settings page. */
export const shellUser = (page: Page): Locator => page.getByTestId('shell-user')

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

/** Opens one settings screen by its label. */
export async function openSettingsItem(page: Page, label: string): Promise<void> {
    await openSettings(page)
    await page.getByTestId('settings-index').getByText(label, { exact: true }).click()
}

/** Clicks an item of the sidebar of the package on the screen. On a phone, open the sidebar first. */
export async function clickSidebarItem(page: Page, label: string): Promise<void> {
    await page.getByTestId('package-sidebar-mounted').getByText(label, { exact: true }).click()
}
