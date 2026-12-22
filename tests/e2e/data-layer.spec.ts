import type { Page } from '@playwright/test'
import { acceptInvite, inviteAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import { login, shellUser, signOut } from './helpers'

// The settings page shows one record of the signed-in user, the theme, which only that user can read

const theme = (page: Page, name: 'system' | 'light' | 'dark') => page.getByTestId(`theme-${name}`)

/** The errors that nothing in the page caught. */
function uncaughtErrors(page: Page): Error[] {
    const errors: Error[] = []
    page.on('pageerror', error => errors.push(error))
    return errors
}

interface Seen {
    text: string
    isDarkChosen: boolean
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
    await login(first, { startAt: `${url}/a/settings` })
    await expect(theme(first, 'system')).toBeChecked()

    const second = await context.newPage()
    await second.goto(`${url}/a/settings`)
    await expect(theme(second, 'system')).toBeChecked()
    await theme(first, 'dark').click()
    await expect(theme(first, 'dark')).toBeChecked()
    // Through the socket of the other tab, with no reload
    await expect(theme(second, 'dark')).toBeChecked()

    // All that the page shows from here on, so that a choice that shows for one moment also counts
    const { email, path } = await inviteAsOwner(server, 'member')
    await first.evaluate(member => {
        const seen: Seen[] = []
        Object.assign(window, { seenByMember: seen })
        new MutationObserver(() => {
            const text = document.body.innerText
            const dark = document.querySelector('[data-testid="theme-dark"]')
            const isDarkChosen = dark?.getAttribute('aria-checked') === 'true'
            if (text.includes(member)) seen.push({ text, isDarkChosen })
        }).observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributeFilter: ['aria-checked'],
        })
    }, email)

    // Another user signs in with no sign-out: the cookie of the browser is then the one of that user
    await second.goto(`${url}${path}`)
    await acceptInvite(second)
    await expect(shellUser(first)).toHaveText(email)
    await expect(theme(first, 'system')).toBeChecked()
    const seen = await first.evaluate(
        () => (window as unknown as { seenByMember: Seen[] }).seenByMember
    )
    expect(seen.length).toBeGreaterThan(0)
    const ofOwner = seen.filter(
        ({ text, isDarkChosen }) => isDarkChosen || text.includes('user@tinycld.org')
    )
    expect(ofOwner).toEqual([])
    await theme(first, 'light').click()
    await expect(theme(first, 'light')).toBeChecked()

    await signOut(first)
    await expect(theme(first, 'light')).toHaveCount(0)

    await login(first, { startAt: `${url}/a/settings` })
    await expect(theme(first, 'dark')).toBeChecked()
    expect(errors).toEqual([])
})
