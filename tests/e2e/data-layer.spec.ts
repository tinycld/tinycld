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
        /** The number of times that the choice of the owner showed after the frame of the owner was gone. */
        __leaks?: number
        /** The frame of the app while the owner is signed in. */
        __frameOfOwner?: Element | null
    }
}

// full load: each `goto` is the first load of another tab, or a link of a mail that a person opens there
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
        const frame = () => document.querySelector('[data-testid="app-frame"]')
        const frameOfOwner = frame()
        window.__frameOfOwner = frameOfOwner
        window.__leaks = 0
        new MutationObserver(() => {
            // Each user gets a new frame. From the moment that the one of the owner is gone, no choice `Dark` can be
            // checked: not a new one, and not the one of the owner, if its page stays.
            if (frame() === frameOfOwner) return
            const checked = '[data-testid="theme-dark"][aria-checked="true"]'
            if (document.querySelector(checked)) window.__leaks = (window.__leaks ?? 0) + 1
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
    expect(await first.evaluate(() => window.__frameOfOwner?.isConnected)).toBe(false)
    expect(await first.evaluate(() => window.__leaks)).toBe(0)
    await theme(first, 'light').click()
    await expect(theme(first, 'light')).toBeChecked()

    await signOut(first)
    await expect(theme(first, 'light')).toHaveCount(0)

    await login(first, { startAt: `${url}/a/settings/appearance` })
    await expect(theme(first, 'dark')).toBeChecked()
    expect(errors).toEqual([])
})
