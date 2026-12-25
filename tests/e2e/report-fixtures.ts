// Members of their own for the specs of the reports. A report reads each row that its reader may see, so a test with the
// seeded owner would read the sales of each test before it.
import type { Page } from '@playwright/test'
import { type NewMember, newMemberOf } from './harness/accounts'
import { test as base, type TestServer } from './harness/test'
import { loginAs } from './helpers'

export { expect } from './harness/test'

export interface FreshMember {
    page: Page
    user: NewMember
}

async function signInNewMember(page: Page, server: TestServer): Promise<NewMember> {
    const user = await newMemberOf(server)
    await loginAs(page, user.email, user.password)
    return user
}

export const test = base.extend<{ freshMember: FreshMember }>({
    /** A new member for this test only, signed in on the page of the test. */
    freshMember: async ({ page, server }, use) => {
        const user = await signInNewMember(page, server)
        await use({ page, user })
    },
})

/**
 * The `test` of a file whose tests read the same rows and add none that another one counts. `p` is the page of the test,
 * signed in as one member of the file, for whom `seed` ran once. A failed test restarts the worker, so the next one gets a
 * new member and a new seed.
 */
export function sharedMemberTest(seed?: (page: Page) => Promise<void>) {
    let member: NewMember | undefined
    return test.extend<{ p: Page }>({
        p: async ({ page, server }, use) => {
            if (member) await loginAs(page, member.email, member.password)
            else {
                const fresh = await signInNewMember(page, server)
                await seed?.(page)
                member = fresh
            }
            await use(page)
        },
    })
}
