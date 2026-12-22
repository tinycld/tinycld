import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'

export const OWNER = 'user@tinycld.org'
export const MEMBER = 'collaborator@tinycld.org'

/**
 * Signs in with the route and writes what the client stores after a sign-in. The other tabs follow at once, and this one
 * after a reload. There is no sign-in form yet: the spec of the form must do this step through the form.
 */
export async function signIn(page: Page, serverUrl: string, email = OWNER) {
    const hash = createHash('sha256').update(serverUrl).digest('hex').slice(0, 16)
    await page.evaluate(
        async ({ hash, email }) => {
            const answer = await fetch('/api/auth/sign-in', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: email, password: 'TestUser1234!' }),
            })
            const { user } = await answer.json()
            localStorage.removeItem(`ferrobase.signedOut.${hash}`)
            localStorage.setItem(`ferrobase.user.${hash}`, user.id)
        },
        { hash, email }
    )
}
