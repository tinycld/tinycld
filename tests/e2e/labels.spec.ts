// The labels of the settings. The hooks that put a label on a record have no screen in core: `use-labels.test.ts` has them.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login, loginAs, openSettingsItem, PHONE, signInAsCollaborator } from './helpers'

const row = (page: Page, name: string) => page.getByTestId(`label-row-${name}`)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name' })
const forEverybody = (page: Page) => page.getByRole('switch', { name: 'For everybody' })

async function boxOf(locator: Locator) {
    await expect(locator).toBeVisible()
    const box = await locator.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

/** The first and the last color: large enough for a finger, and not outside the screen. */
async function expectColorsForFinger(page: Page, screenWidth: number) {
    for (const color of ['Black', 'Dark magenta 3']) {
        const { x, width, height } = await boxOf(button(page, color))
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44)
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x + width).toBeLessThanOrEqual(screenWidth)
    }
}

async function openLabels(page: Page) {
    await openSettingsItem(page, 'Labels')
    await expect(button(page, 'New label')).toBeVisible()
}

test('a shared label reaches each member, and a personal label stays with its user', async ({
    page,
}) => {
    await login(page)
    await openLabels(page)
    const collaborator = await signInAsCollaborator(page)
    const other = collaborator.page
    await openLabels(other)

    await button(page, 'New label').click()
    await button(page, 'Save').click()
    await expect(page.getByText('Name is required', { exact: true })).toBeVisible()
    await nameInput(page).fill('Urgent')
    await forEverybody(page).click()
    await button(page, 'Save').click()
    await expect(row(page, 'Urgent')).toContainText('Shared')

    // The page of the member does not load again
    await expect(row(other, 'Urgent')).toContainText('Shared')
    await expect(row(other, 'Urgent').getByRole('button')).toHaveCount(0)

    await button(page, 'Edit label Urgent').click()
    await expect(nameInput(page)).toHaveValue('Urgent')
    // A label stays shared or personal
    await expect(forEverybody(page)).toHaveCount(0)
    await nameInput(page).fill('Very urgent')
    // The ten grays are one row
    const black = await boxOf(button(page, 'Black'))
    expect((await boxOf(button(page, 'White'))).y).toBe(black.y)
    await button(page, 'Dark green 2').click()
    await button(page, 'Save').click()
    await expect(row(other, 'Very urgent')).toBeVisible()
    await expect(row(other, 'Urgent')).toHaveCount(0)
    await button(page, 'Edit label Very urgent').click()
    await expect(page.getByText('Dark green 2', { exact: true })).toBeVisible()
    await button(page, 'Cancel').click()

    await button(other, 'New label').click()
    await expect(nameInput(other)).toBeFocused()
    await expect(forEverybody(other)).toHaveCount(0)
    await nameInput(other).fill('Mine')
    await nameInput(other).press('Enter')
    await expect(row(other, 'Mine')).toBeVisible()
    await expect(row(other, 'Mine')).not.toContainText('Shared')

    await button(page, 'Delete label Very urgent').click()
    await expect(page.getByRole('dialog')).toContainText('Very urgent')
    await button(page, 'Delete').click()
    await expect(row(page, 'Very urgent')).toHaveCount(0)
    // The member's page got the delete, so the owner's page had the time to get `Mine`
    await expect(row(other, 'Very urgent')).toHaveCount(0)
    await expect(row(page, 'Mine')).toHaveCount(0)

    await button(other, 'Delete label Mine').click()
    await button(other, 'Delete').click()
    await expect(row(other, 'Mine')).toHaveCount(0)
    await collaborator.close()
})

test('the keyboard saves and cancels, and the focus goes back', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openLabels(page)
    await expect(page.getByText('No labels yet', { exact: true })).toBeVisible()

    await button(page, 'New label').press('Enter')
    await nameInput(page).fill('Home')
    await nameInput(page).press('Enter')
    await expect(row(page, 'Home')).toBeVisible()
    await expect(button(page, 'New label')).toBeFocused()

    await button(page, 'Edit label Home').press('Enter')
    await nameInput(page).fill('Not saved')
    await nameInput(page).press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, 'Edit label Home')).toBeFocused()

    await button(page, 'Edit label Home').press('Enter')
    await expect(nameInput(page)).toHaveValue('Home')
    await nameInput(page).fill('House')
    await nameInput(page).press('Enter')
    await expect(row(page, 'House')).toBeVisible()
    await expect(button(page, 'Edit label House')).toBeFocused()

    // The button that opened this dialog goes away with its row
    await button(page, 'Delete label House').press('Enter')
    await button(page, 'Delete').press('Enter')
    await expect(row(page, 'House')).toHaveCount(0)
    await expect(button(page, 'New label')).toBeFocused()
})

// The next two answer the writes in place of the server: no rule refuses what this screen offers, and no package of core
// keeps a label from its delete.
test('a save on its way keeps its dialog open, and a refusal shows there', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openLabels(page)
    writes.start()
    await button(page, 'New label').click()
    await nameInput(page).fill('Home')
    await button(page, 'Save').click()
    await expect(button(page, 'Cancel')).toBeDisabled()

    await nameInput(page).press('Escape')
    await button(page, 'Close').click()
    await page.mouse.click(5, 5)
    await expect(nameInput(page)).toHaveValue('Home')
    await writes.refuse('rule_denied')
    const dialog = page.getByRole('dialog', { name: 'New label' })
    await expect(dialog.getByText('You cannot make this label.')).toBeVisible()
    await expect(nameInput(page)).toHaveValue('Home')

    await nameInput(page).press('Escape')
    await expect(dialog).toHaveCount(0)
    await button(page, 'New label').click()
    await expect(nameInput(page)).toHaveValue('')
    await expect(dialog.getByText('You cannot make this label.')).toHaveCount(0)
})

test('a refused delete gives the row and the focus back, and closes no other dialog', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openLabels(page)
    await button(page, 'New label').click()
    await nameInput(page).fill('Home')
    await nameInput(page).press('Enter')
    // The row shows before the answer of the server, which closes the dialog
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row(page, 'Home')).toBeVisible()
    writes.start()

    await button(page, 'Delete label Home').press('Enter')
    await button(page, 'Delete').press('Enter')
    await expect(row(page, 'Home')).toHaveCount(0)
    await writes.refuse('conflict')
    await expect(page.getByTestId('toast-card')).toContainText('This label is in use')
    await expect(button(page, 'Delete label Home')).toBeFocused()

    await button(page, 'Delete label Home').press('Enter')
    await button(page, 'Delete').press('Enter')
    await expect(row(page, 'Home')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(button(page, 'New label')).toBeFocused()
    await button(page, 'New label').press('Enter')
    await nameInput(page).fill('Work')
    await writes.refuse('conflict')
    await expect(row(page, 'Home')).toBeAttached()
    await expect(nameInput(page)).toHaveValue('Work')
})

test('a guest gets a sentence, and no label', async ({ page, newMember }) => {
    const { email, password } = await newMember('guest')
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Labels')
    await expect(page.getByText('A guest cannot use labels.', { exact: true })).toBeVisible()
    await expect(button(page, 'New label')).toHaveCount(0)
})

// As wide as a desktop: the input makes the difference, not the width
test.describe('on a large screen with touch', () => {
    test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true })

    test('the colors are large enough for a finger', async ({ page, newMember }) => {
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        await openLabels(page)
        await button(page, 'New label').click()
        await expectColorsForFinger(page, 1180)
        await button(page, 'Dark green 2').tap()
        await expect(page.getByText('Dark green 2', { exact: true })).toBeVisible()
    })
})

// The dialogs are sheets there
test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('a member makes, renames and deletes a label', async ({ page, newMember }) => {
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        await openLabels(page)
        await button(page, 'New label').click()
        await nameInput(page).fill('Trip')
        await button(page, 'Save').click()
        await expect(row(page, 'Trip')).toBeVisible()

        await button(page, 'Edit label Trip').click()
        await nameInput(page).fill('Journey')
        await expectColorsForFinger(page, PHONE.width)
        // Beside the circle, and still on the target
        await button(page, 'Dark green 2').click({ position: { x: 3, y: 22 } })
        await expect(page.getByText('Dark green 2', { exact: true })).toBeVisible()
        await button(page, 'Save').click()
        await expect(row(page, 'Journey')).toBeVisible()

        await button(page, 'Delete label Journey').click()
        await button(page, 'Delete').click()
        await expect(row(page, 'Journey')).toHaveCount(0)
        await expect(button(page, 'New label')).toBeFocused()
        await expect(page.getByText('No labels yet', { exact: true })).toBeVisible()
    })
})
