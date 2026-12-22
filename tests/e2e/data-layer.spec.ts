import type { Page } from '@playwright/test'
import { MEMBER, OWNER, signIn } from './harness/sign-in'
import { expect, test } from './harness/test'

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
    const { url } = await startSecondServer()
    const first = await context.newPage()
    const errors = uncaughtErrors(first)
    await first.goto(url)
    await expect(user(first)).toHaveText('Signed out')
    await expect(note(first)).toHaveCount(0)
    await signIn(first, url)
    await first.reload()
    await expect(note(first)).toHaveText('No note')

    const second = await context.newPage()
    await second.goto(url)
    await expect(note(second)).toHaveText('No note')
    await first.getByRole('button', { name: 'Save a note' }).click()
    await expect(note(first)).toHaveText('Note of the owner')
    // Through the socket of the other tab, with no reload
    await expect(note(second)).toHaveText('Note of the owner')

    // Every text that the page shows from here on, so that a note that shows for one moment also counts
    await first.evaluate(() => {
        const seen: string[] = []
        Object.assign(window, { seenByMember: seen })
        new MutationObserver(() => {
            const text = document.body.innerText
            if (text.includes('collaborator@tinycld.org')) seen.push(text)
        }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })

    // Another user signs in with no sign-out: the cookie of the browser is then the one of that user
    await signIn(second, url, MEMBER)
    await expect(user(first)).toHaveText(MEMBER)
    await expect(note(first)).toHaveText('No note')
    const seen = await first.evaluate(
        () => (window as unknown as { seenByMember: string[] }).seenByMember
    )
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter(text => text.includes('Note of the owner'))).toEqual([])
    await first.getByRole('button', { name: 'Save a note' }).click()
    await expect(note(first)).toHaveText('Note of the member')

    await first.getByRole('button', { name: 'Sign out' }).click()
    await expect(user(first)).toHaveText('Signed out')
    await expect(note(first)).toHaveCount(0)

    await signIn(first, url, OWNER)
    await first.reload()
    await expect(note(first)).toHaveText('Note of the owner')
    expect(errors).toEqual([])
})
