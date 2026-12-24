import { expect, test } from './harness/test'
import {
    appShell,
    expectSignedInAs,
    login,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
} from './helpers'

const LIVE_QUERY_ERROR = /Live Query Error|was manually cleaned up/

test('sign-out in one tab signs out the other tab', async ({ context }) => {
    const first = await context.newPage()
    await login(first)
    const second = await context.newPage()
    await second.goto('/')
    await expect(appShell(second)).toBeVisible()

    await signOut(first)
    await expect(second.getByTestId('identifier')).toBeVisible()
    await expect(second.getByText(TEST_USER_EMAIL)).toHaveCount(0)
    // It is for a session that the server ended, not for a sign-out of the user
    await expect(first.getByTestId('sign-in-notice')).toHaveCount(0)
    await expect(second.getByTestId('sign-in-notice')).toHaveCount(0)

    // It stays signed out: no tab finds a session after a new start
    for (const page of [first, second]) {
        await page.reload()
        await expect(page.getByTestId('identifier')).toBeVisible()
        await expect(appShell(page)).toHaveCount(0)
    }
})

// The next sign-in is in the same tab, with no reload: the stores that the first user filled are the ones of the second
test('a sign-out breaks no live query, and the next user sees only their own data', async ({
    page,
}) => {
    const errors: string[] = []
    page.on('console', message => {
        if (LIVE_QUERY_ERROR.test(message.text())) errors.push(message.text())
    })
    page.on('pageerror', error => errors.push(error.message))

    await login(page)
    await signOut(page)
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(appShell(page)).toBeVisible()

    await expectSignedInAs(page, TEST_COLLABORATOR_EMAIL)
    await expect(page.getByText(TEST_USER_EMAIL)).toHaveCount(0)
    expect(errors).toEqual([])
})
