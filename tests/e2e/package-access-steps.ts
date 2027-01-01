import type { Page } from '@playwright/test'
import { expect } from './harness/test'
import { watchSaves } from './held-writes'
import { findMember, login, openMembers } from './helpers'

/** The radio of one level of `shortcutstub` in the drawer of a person. */
export const accessLevel = (page: Page, name: string) =>
    page.getByTestId(`package-access-shortcutstub-${name}`)

/**
 * Signs in as the owner and opens the drawer of the person in Settings → Members. The function that it gives chooses a
 * level, and waits until the server has it.
 */
export async function manageAccess(page: Page, email: string) {
    const saves = watchSaves(page)
    await login(page)
    await openMembers(page)
    await (await findMember(page, email)).click()
    await expect(accessLevel(page, 'default')).toBeChecked()
    let count = 0
    return async (name: string) => {
        await accessLevel(page, name).click()
        count += 1
        // The radio shows the new level before the server has it
        await expect.poll(() => saves).toHaveLength(count)
    }
}
