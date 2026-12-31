// A group with more members than one screen shows: the list has only the rows that are near the screen. The seed makes
// the group and its 60 members.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem, PHONE } from './helpers'

test.use({ seedEnv: 'test-large-group' })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const member = (page: Page, number: string) =>
    page.getByTestId(`group-member-crew${number}@tinycld.org`)

async function openCrew(page: Page) {
    await page.getByTestId('group-row-Large crew').click()
    await expect(member(page, '01')).toBeVisible()
    return page.getByRole('dialog', { name: 'Large crew', exact: true })
}

async function scrollToMember(page: Page, number: string) {
    await member(page, '01').hover()
    // The list learns its height as it goes, so one turn of the wheel does not reach the end
    await expect(async () => {
        await page.mouse.wheel(0, 1_000)
        await expect(member(page, number)).toBeInViewport({ timeout: 500 })
    }).toPass()
}

async function remove(page: Page, number: string) {
    await button(page, `Remove Crew ${number}`).click()
    await button(page, 'Remove').click()
    await expect(member(page, number)).toHaveCount(0)
}

// One test for both sizes: each removal changes the group of the server
test('a member of a long list is removed, and the focus stays in the drawer, at both sizes', async ({
    page,
}) => {
    await login(page)
    await openSettingsItem(page, 'Groups')
    const drawer = await openCrew(page)
    await expect(member(page, '60')).toHaveCount(0)
    await scrollToMember(page, '60')
    await remove(page, '60')
    const search = page.getByRole('textbox', { name: 'Add a person', exact: true })
    await expect(search).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await page.setViewportSize(PHONE)
    await openCrew(page)
    await expect(member(page, '59')).toHaveCount(0)
    await scrollToMember(page, '59')
    await remove(page, '59')
    // A phone gets no focus in the search, whose keyboard would cover the members
    await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
    await remove(page, '57')
    await expect(button(page, 'Remove Crew 58')).toBeFocused()
})
