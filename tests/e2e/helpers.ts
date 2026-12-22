import { expect, type Locator, type Page } from '@playwright/test'

// The accounts of `packages/core/seed.ts`
export const TEST_USER_EMAIL = 'user@tinycld.org'
export const TEST_USER_USERNAME = 'tester'
export const TEST_USER_PASSWORD = 'TestUser1234!'
export const TEST_USER_NAME = 'Test User'
export const TEST_COLLABORATOR_EMAIL = 'collaborator@tinycld.org'
export const TEST_COLLABORATOR_PASSWORD = 'TestUser1234!'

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
