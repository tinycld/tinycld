// The list of the labels holds only the rows on the screen. The 300 shared labels come from the seed `test-many-labels`,
// which no other spec has: each page of the worker's server would show them. The dialog with the same list is on the page
// of the fixture package `automationstub`, because core itself puts labels on no record.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, navigateToPackage, openSettingsItem, PHONE } from './helpers'

test.use({ seedEnv: 'test-many-labels' })

const WIDE = { width: 1280, height: 800 }

const rows = (page: Page) => page.getByTestId(/^label-row-/)
const row = (page: Page, name: string) => page.getByTestId(`label-row-${name}`)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name' })

async function openLabels(page: Page) {
    await openSettingsItem(page, 'Labels')
    await expect(row(page, 'Label 001')).toBeVisible()
}

/** Scrolls with the wheel over the list, as a person does. */
async function scrollTo(page: Page, target: Locator, step = 5_000) {
    await rows(page).first().hover()
    await expect(async () => {
        await page.mouse.wheel(0, step)
        await expect(target).toBeInViewport({ ratio: 1, timeout: 200 })
    }).toPass()
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

/** The height of all rows: a row outside the screen is not in the page. */
const heightOfRows = (page: Page) =>
    rows(page)
        .first()
        .evaluate(element => {
            let box = element.parentElement
            while (box !== null && box.scrollHeight <= box.clientHeight + 1_000) {
                box = box.parentElement
            }
            if (box === null) throw new Error('the list does not scroll')
            return box.scrollHeight
        })

async function addShared(page: Page, name: string) {
    await button(page, 'New label').click()
    await nameInput(page).fill(name)
    await page.getByRole('switch', { name: 'For everybody' }).click()
    await button(page, 'Save').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function deleteLabel(page: Page, name: string) {
    await button(page, `Delete label ${name}`).click()
    await button(page, 'Delete').click()
    await expect(row(page, name)).toHaveCount(0)
}

async function expectNewLabelShown(page: Page, name: string) {
    await expect(row(page, 'Label 300')).toHaveCount(0)
    await button(page, 'New label').click()
    await nameInput(page).fill(name)
    await nameInput(page).press('Enter')
    await expect(button(page, `Edit label ${name}`)).toBeFocused()
    await expect(row(page, name)).toBeInViewport({ ratio: 1 })
    // The other tests of this worker have the same server
    await deleteLabel(page, name)
}

// One test, so that the second screen knows which label is the last one
test('the last label can be changed and deleted, and the focus follows it', async ({ page }) => {
    await login(page)
    for (const { viewport, last, before } of [
        { viewport: WIDE, last: 'Label 300', before: 'Label 299' },
        { viewport: PHONE, last: 'Label 299', before: 'Label 298' },
    ]) {
        await page.setViewportSize(viewport)
        await openLabels(page)
        expect(await rows(page).count()).toBeLessThan(60)

        await scrollTo(page, row(page, last))
        await button(page, `Edit label ${last}`).click()
        await nameInput(page).press('Escape')
        await expect(button(page, `Edit label ${last}`)).toBeFocused()

        // The new name moves the row to the start of the list, which is not in the page now
        await button(page, `Edit label ${last}`).click()
        const first = `A ${last}`
        await nameInput(page).fill(first)
        await nameInput(page).press('Enter')
        await expect(button(page, `Edit label ${first}`)).toBeFocused()
        await expect(row(page, first)).toBeInViewport({ ratio: 1 })

        await button(page, `Edit label ${first}`).click()
        await nameInput(page).fill(last)
        await nameInput(page).press('Enter')
        await expect(button(page, `Edit label ${last}`)).toBeFocused()
        await expect(row(page, last)).toBeInViewport({ ratio: 1 })

        await deleteLabel(page, last)
        await expect(button(page, `Delete label ${before}`)).toBeFocused()
        await expect(row(page, before)).toBeInViewport({ ratio: 1 })
    }
})

for (const { size, viewport } of [
    { size: 'a wide screen', viewport: WIDE },
    { size: 'a phone', viewport: PHONE },
]) {
    test.describe(`on ${size}`, () => {
        test.use({ viewport })

        // Each name sorts to the end of the list, which is not in the page when the dialog closes
        test('a new label shows, with the focus on its button', async ({ page }) => {
            await login(page)
            await openLabels(page)
            await button(page, 'New label').click()
            await nameInput(page).press('Escape')
            await expect(button(page, 'New label')).toBeFocused()
            await expectNewLabelShown(page, `Zebra ${size}`)
        })

        test('a new label shows in the dialog of a package too', async ({ page }) => {
            await login(page)
            await navigateToPackage(page, 'automationstub')
            await button(page, 'Manage labels').click()
            await expect(row(page, 'Label 001')).toBeVisible()
            await expectNewLabelShown(page, `Zoo ${size}`)
        })

        test('the dialog of a package shows the list, no higher than the screen', async ({
            page,
        }) => {
            await login(page)
            await navigateToPackage(page, 'automationstub')
            await button(page, 'Manage labels').click()
            const dialog = page.getByRole('dialog', { name: 'Labels' })
            await expect(row(page, 'Label 001')).toBeInViewport({ ratio: 1 })
            await expect(dialog).toBeInViewport({ ratio: 1 })
            expect((await boxOf(dialog)).height).toBeGreaterThan(viewport.height / 2)
            expect(await rows(page).count()).toBeLessThan(60)
            await scrollTo(page, row(page, 'Label 298'))
            await button(page, 'Edit label Label 298').click()
            await expect(nameInput(page)).toHaveValue('Label 298')
            await nameInput(page).press('Escape')
            await expect(button(page, 'Edit label Label 298')).toBeFocused()
        })
    })
}

test('a new label shows also when its row comes after the end of the dialog', async ({ page }) => {
    const held: (() => void)[] = []
    // The server sends the row before the answer to the save. Here the row comes later, as after a lost connection
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        server.onMessage(message => {
            const send = () => socket.send(message)
            if (String(message).includes('"name":"Zulu"')) held.push(send)
            else send()
        })
    })
    await login(page)
    await openLabels(page)
    await button(page, 'New label').click()
    await nameInput(page).fill('Zulu')
    await nameInput(page).press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, 'New label')).toBeFocused()
    expect(held.length).toBeGreaterThan(0)
    for (const send of held) send()
    await expect(button(page, 'Edit label Zulu')).toBeFocused()
    await expect(row(page, 'Zulu')).toBeInViewport({ ratio: 1 })
})

test('Tab goes through the rows in their order, also those that were not in the page', async ({
    page,
}) => {
    await login(page)
    await openLabels(page)
    await button(page, 'New label').focus()
    await expect(row(page, 'Label 060')).toHaveCount(0)
    for (let index = 1; index <= 60; index++) {
        const name = `Label ${String(index).padStart(3, '0')}`
        await page.keyboard.press('Tab')
        await expect(button(page, `Edit label ${name}`)).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(button(page, `Delete label ${name}`)).toBeFocused()
    }
})

test('a label that comes in above does not move the rows on the screen', async ({
    page,
    browser,
    server,
}) => {
    await login(page)
    await openLabels(page)
    const context = await browser.newContext({ baseURL: server.url })
    const other = await context.newPage()
    await login(other)
    await openLabels(other)

    // At the top, the new row shows, and the button above the rows stays
    await addShared(other, 'A first')
    await expect(row(page, 'A first')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'New label')).toBeInViewport({ ratio: 1 })

    const watched = row(page, 'Label 060')
    await scrollTo(page, watched, 300)
    const [{ y }, height] = [await boxOf(watched), await heightOfRows(page)]
    await addShared(other, 'A second')
    await expect.poll(() => heightOfRows(page)).toBeGreaterThan(height)
    await expect.poll(async () => Math.abs((await boxOf(watched)).y - y)).toBeLessThan(2)

    // The next test of this worker has the same server
    await deleteLabel(other, 'A first')
    await deleteLabel(other, 'A second')
    await context.close()
})
