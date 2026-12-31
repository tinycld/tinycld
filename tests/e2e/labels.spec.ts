// The labels of the settings. The hooks that put a label on a record have no screen in core: `use-labels.test.ts` has them.
import type { Locator, Page } from '@playwright/test'
import { setPackageAccess } from './harness/accounts'
import { expect, test } from './harness/test'
import { deletesIn, holdWrites, watchSaves } from './held-writes'
import {
    layoutSizeOf,
    login,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'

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

/** Large enough for a finger, and not outside the screen of a phone. */
async function expectForFinger(target: Locator) {
    const { x, width } = await boxOf(target)
    const size = await layoutSizeOf(target)
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(PHONE.width)
}

async function openLabels(page: Page) {
    await openSettingsItem(page, 'Labels')
    await expect(button(page, 'New label')).toBeVisible()
}

/** Opens the dialog of the fixture package. Gives its element with `text`. */
async function openLabelDialog(page: Page, text: string): Promise<Locator> {
    await navigateToPackage(page, 'automationstub')
    await button(page, 'Manage labels').click()
    const content = page.getByRole('dialog', { name: 'Labels' }).getByText(text, { exact: true })
    await expect(content).toBeVisible()
    return content
}

async function roomInDialogBelow(content: Locator) {
    const dialog = await boxOf(content.page().getByRole('dialog', { name: 'Labels' }))
    const { y, height } = await boxOf(content)
    return dialog.y + dialog.height - y - height
}

function browserOf(page: Page) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    return browser
}

test('a shared label reaches each member, and a personal label stays with its user', async ({
    page,
}) => {
    await login(page)
    await openLabels(page)
    // Not `signInAsCollaborator`: `watchSaves` must start before the page loads the app
    const context = await browserOf(page).newContext()
    const other = await context.newPage()
    const savesOfOther = watchSaves(other)
    await loginAs(other, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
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
    await expect.poll(() => deletesIn(savesOfOther)).toBe(1)
    await context.close()
})

test('of two admins who change a label, each keeps the change of the other', async ({
    page,
    newMember,
}) => {
    await login(page)
    await openLabels(page)
    await button(page, 'New label').click()
    await nameInput(page).fill('Pair')
    await forEverybody(page).click()
    await button(page, 'Save').click()
    await expect(row(page, 'Pair')).toBeVisible()
    const { email, password } = await newMember('admin')
    const context = await browserOf(page).newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await openLabels(other)

    await button(page, 'Edit label Pair').click()
    await nameInput(page).fill('Pair of two')
    await button(other, 'Edit label Pair').click()
    await button(other, 'Dark green 2').click()
    await button(other, 'Save').click()
    // The open dialog follows where this admin changed nothing
    await expect(page.getByText('Dark green 2', { exact: true })).toBeVisible()
    await expect(nameInput(page)).toHaveValue('Pair of two')
    await button(page, 'Save').click()
    await button(other, 'Edit label Pair of two').click()
    await expect(other.getByText('Dark green 2', { exact: true })).toBeVisible()
    await button(other, 'Cancel').click()

    await button(page, 'Edit label Pair of two').click()
    await nameInput(page).fill('Trio')
    await button(page, 'Black').click()
    await button(other, 'Edit label Pair of two').click()
    await nameInput(other).fill('Couple')
    await button(other, 'White').click()
    await button(other, 'Save').click()
    await expect(page.getByText('Another person changed this to Couple')).toBeVisible()
    await expect(page.getByText('Another person changed this to White')).toBeVisible()
    await button(page, 'Save').click()
    await expect(row(other, 'Trio')).toBeVisible()

    // A label that goes away while its dialog is open
    await button(page, 'Edit label Trio').click()
    await nameInput(page).fill('Late')
    await button(other, 'Delete label Trio').click()
    await button(other, 'Delete').click()
    await expect(row(page, 'Trio')).toHaveCount(0)
    await button(page, 'Save').click()
    await expect(page.getByText('Another person deleted this.')).toBeVisible()
    await expect(nameInput(page)).toHaveValue('Late')
    await button(page, 'Cancel').click()
    await context.close()
})

test('the keyboard saves and cancels, and the focus goes back', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openLabels(page)
    await expect(page.getByText('No labels yet', { exact: true })).toBeVisible()

    await button(page, 'New label').press('Enter')
    await nameInput(page).press('Escape')
    await expect(button(page, 'New label')).toBeFocused()

    await button(page, 'New label').press('Enter')
    await nameInput(page).fill('Home')
    await nameInput(page).press('Enter')
    await expect(row(page, 'Home')).toBeVisible()
    await expect(button(page, 'Edit label Home')).toBeFocused()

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

for (const { lost, isStored } of [
    { lost: 'answer', isStored: true },
    { lost: 'save', isStored: false },
]) {
    test(`a second save after a lost ${lost} makes one label, with the newest name`, async ({
        page,
        newMember,
    }) => {
        const writes = await holdWrites(page)
        const { email, password } = await newMember('admin')
        await loginAs(page, email, password)
        await openLabels(page)
        await button(page, 'New label').click()
        const first = `Lost ${lost} first`
        const newest = `Lost ${lost} newest`
        await nameInput(page).fill(first)
        writes.start()
        await button(page, 'Save').click()
        if (isStored) await writes.loseAnswer()
        else await writes.loseWrite()
        const dialog = page.getByRole('dialog', { name: 'New label' })
        // Soft: a wrong text must not hide a second label
        await expect
            .soft(dialog)
            .toContainText(
                'The server did not answer. Your change may be saved: look before you try again.'
            )
        // The server can have the label already, and there it stays personal
        await expect.soft(forEverybody(page)).toHaveCount(0)
        await expect
            .soft(dialog)
            .toContainText('Only for you. You cannot change this after a save.')
        writes.stop()

        await nameInput(page).fill(newest)
        await button(page, 'Save').click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(row(page, newest)).toHaveCount(1)
        await expect(row(page, first)).toHaveCount(0)
    })
}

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

test('the dialog of a package is as high as its labels', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    const empty = await openLabelDialog(page, 'No labels yet')
    await expect.poll(() => roomInDialogBelow(empty)).toBeLessThan(40)

    await button(page, 'New label').click()
    await nameInput(page).fill('Home')
    await nameInput(page).press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(button(page, 'Edit label Home')).toBeFocused()
    await expect.poll(() => roomInDialogBelow(row(page, 'Home'))).toBeLessThan(40)
})

test('the dialog of a package is as high as the sentence for a guest', async ({
    page,
    newMember,
    server,
}) => {
    const { id, email, password } = await newMember('guest')
    // A guest has no app until a manager gives access to it
    await setPackageAccess(server, id, 'automationstub', 'full')
    await loginAs(page, email, password)
    const sentence = await openLabelDialog(page, 'A guest cannot use labels.')
    await expect.poll(() => roomInDialogBelow(sentence)).toBeLessThan(40)
})

test('after a delete, the focus goes to the row that takes the place', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openLabels(page)
    await expect(page.getByRole('region', { name: 'Labels', exact: true })).toBeVisible()
    for (const name of ['Ant', 'Bee', 'Cat', 'Dog']) {
        await button(page, 'New label').click()
        await nameInput(page).fill(name)
        await nameInput(page).press('Enter')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(row(page, name)).toBeVisible()
    }
    const context = await browserOf(page).newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await openLabels(other)

    // Another page deletes the label of the open dialog
    await button(page, 'Edit label Bee').press('Enter')
    await expect(nameInput(page)).toHaveValue('Bee')
    await button(other, 'Delete label Bee').click()
    await button(other, 'Delete').click()
    await expect(row(page, 'Bee')).toHaveCount(0)
    await nameInput(page).press('Escape')
    await expect(button(page, 'Edit label Cat')).toBeFocused()
    await context.close()

    for (const { name, next } of [
        { name: 'Ant', next: 'Delete label Cat' },
        { name: 'Dog', next: 'Delete label Cat' },
        { name: 'Cat', next: 'New label' },
    ]) {
        await button(page, `Delete label ${name}`).press('Enter')
        await button(page, 'Delete').press('Enter')
        await expect(row(page, name)).toHaveCount(0)
        await expect(button(page, next)).toBeFocused()
    }
    // The three of this loop, and no one of this page before them
    await expect.poll(() => deletesIn(saves)).toBe(3)
})

test('a guest gets a sentence, and no label', async ({ page, newMember }) => {
    const { email, password } = await newMember('guest')
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Labels')
    await expect(page.getByText('A guest cannot use labels.', { exact: true })).toBeVisible()
    await expect(button(page, 'New label')).toHaveCount(0)
})

// The dialogs are sheets there
test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('a member makes, renames and deletes a label', async ({ page, newMember }) => {
        const saves = watchSaves(page)
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        await openLabels(page)
        await button(page, 'New label').click()
        await nameInput(page).fill('Trip')
        await button(page, 'Save').click()
        await expect(row(page, 'Trip')).toBeVisible()

        await expectForFinger(button(page, 'Edit label Trip'))
        await button(page, 'Edit label Trip').click()
        await nameInput(page).fill('Journey')
        // The first and the last color
        await expectForFinger(button(page, 'Black'))
        await expectForFinger(button(page, 'Dark magenta 3'))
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
        await expect.poll(() => deletesIn(saves)).toBe(1)
    })
})
