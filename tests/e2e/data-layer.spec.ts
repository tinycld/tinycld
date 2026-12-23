import type { Page } from '@playwright/test'
import { acceptInvite, inviteAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import { login, shellUser, signOut } from './helpers'

// The page Appearance shows one record of the signed-in user, the theme, which only that user can read. The settings
// page names the user.

const theme = (page: Page, name: 'system' | 'light' | 'dark') => page.getByTestId(`theme-${name}`)

/** The errors that nothing in the page caught. */
function uncaughtErrors(page: Page): Error[] {
    const errors: Error[] = []
    page.on('pageerror', error => errors.push(error))
    return errors
}

declare global {
    interface Window {
        /** Each text of the page that names the member. */
        __textsOfMember?: string[]
        /** The number of times that the page of another user than the owner showed the choice of the owner. */
        __leaks?: number
        /** The choice `Dark` on the page of the owner. */
        __darkOfOwner?: Element | null
    }
}

test('a record shows in the other tab, and no other user sees it', async ({
    context,
    startSecondServer,
}) => {
    // A server of its own: the test needs users with no choice
    const server = await startSecondServer()
    const { url } = server
    const first = await context.newPage()
    const errors = uncaughtErrors(first)
    await login(first, { startAt: `${url}/a/settings/appearance` })
    await expect(theme(first, 'system')).toBeChecked()

    const second = await context.newPage()
    await second.goto(`${url}/a/settings/appearance`)
    await expect(theme(second, 'system')).toBeChecked()
    await theme(first, 'dark').click()
    await expect(theme(first, 'dark')).toBeChecked()
    // Through the socket of the other tab, with no reload
    await expect(theme(second, 'dark')).toBeChecked()

    const account = await context.newPage()
    await account.goto(`${url}/a/settings`)
    await expect(shellUser(account)).toHaveText('user@tinycld.org')

    // All that the two pages show from here on, so that a value that shows for one moment also counts
    const { email, path } = await inviteAsOwner(server, 'member')
    await account.evaluate(member => {
        const texts: string[] = []
        window.__textsOfMember = texts
        new MutationObserver(() => {
            const text = document.body.innerText
            if (text.includes(member)) texts.push(text)
        }).observe(document.body, { subtree: true, childList: true, characterData: true })
    }, email)
    await first.evaluate(() => {
        const find = () => document.querySelector('[data-testid="theme-dark"]')
        window.__darkOfOwner = find()
        window.__leaks = 0
        new MutationObserver(() => {
            // Another user gets a new page, so the choice of the owner can only show in another element
            const dark = find()
            const isOther = dark !== null && dark !== window.__darkOfOwner
            if (isOther && dark.getAttribute('aria-checked') === 'true') {
                window.__leaks = (window.__leaks ?? 0) + 1
            }
        }).observe(document.body, {
            subtree: true,
            childList: true,
            attributeFilter: ['aria-checked'],
        })
    })

    // Another user signs in with no sign-out: the cookie of the browser is then the one of that user
    await second.goto(`${url}${path}`)
    await acceptInvite(second)
    await expect(shellUser(account)).toHaveText(email)
    const texts = await account.evaluate(() => window.__textsOfMember ?? [])
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.filter(text => text.includes('user@tinycld.org'))).toEqual([])

    await expect(theme(first, 'system')).toBeChecked()
    expect(await first.evaluate(() => window.__darkOfOwner?.isConnected)).toBe(false)
    expect(await first.evaluate(() => window.__leaks)).toBe(0)
    await theme(first, 'light').click()
    await expect(theme(first, 'light')).toBeChecked()

    await signOut(first)
    await expect(theme(first, 'light')).toHaveCount(0)

    await login(first, { startAt: `${url}/a/settings/appearance` })
    await expect(theme(first, 'dark')).toBeChecked()
    expect(errors).toEqual([])
})
