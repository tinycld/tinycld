import type { Page } from '@playwright/test'
import { acceptInvite, inviteAsOwner } from './harness/accounts'
import { expect, test } from './harness/test'
import { login } from './helpers'

// The start page shows one record of the signed-in user, which only that user can read

const note = (page: Page) => page.getByTestId('start-note')
const user = (page: Page) => page.getByTestId('shell-user')

/** The errors that nothing in the page caught. */
function uncaughtErrors(page: Page): Error[] {
    const errors: Error[] = []
    page.on('pageerror', error => errors.push(error))
    return errors
}

test('a record shows in the other tab, and no other user sees it', async ({
    context,
    startSecondServer,
}) => {
    // A server of its own: the test needs users with no note
    const server = await startSecondServer()
    const { url } = server
    const first = await context.newPage()
    const errors = uncaughtErrors(first)
    await login(first, { startAt: url })
    await expect(note(first)).toHaveText('No note')

    const second = await context.newPage()
    await second.goto(url)
    await expect(note(second)).toHaveText('No note')
    await first.getByRole('button', { name: 'Save a note' }).click()
    await expect(note(first)).toHaveText('Note of the owner')
    // Through the socket of the other tab, with no reload
    await expect(note(second)).toHaveText('Note of the owner')

    // Every text that the page shows from here on, so that a note that shows for one moment also counts
    const { email, path } = await inviteAsOwner(server, 'member')
    await first.evaluate(member => {
        const seen: string[] = []
        Object.assign(window, { seenByMember: seen })
        new MutationObserver(() => {
            const text = document.body.innerText
            if (text.includes(member)) seen.push(text)
        }).observe(document.body, { subtree: true, childList: true, characterData: true })
    }, email)

    // Another user signs in with no sign-out: the cookie of the browser is then the one of that user
    await second.goto(`${url}${path}`)
    await acceptInvite(second)
    await expect(user(first)).toHaveText(email)
    await expect(note(first)).toHaveText('No note')
    const seen = await first.evaluate(
        () => (window as unknown as { seenByMember: string[] }).seenByMember
    )
    expect(seen.length).toBeGreaterThan(0)
    const ofOwner = seen.filter(
        text => text.includes('Note of the owner') || text.includes('user@tinycld.org')
    )
    expect(ofOwner).toEqual([])
    await first.getByRole('button', { name: 'Save a note' }).click()
    await expect(note(first)).toHaveText('Note of the member')

    await first.getByRole('button', { name: 'Sign out' }).click()
    await expect(first.getByTestId('identifier')).toBeVisible()
    await expect(note(first)).toHaveCount(0)

    await login(first, { startAt: url })
    await expect(note(first)).toHaveText('Note of the owner')
    expect(errors).toEqual([])
})
