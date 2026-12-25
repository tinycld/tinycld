// A form in a sheet of a phone that turns on its side with a focused field. The sheet stays a sheet, and has little
// height. Playwright has no keyboard of a device, so a lower window takes its place: this covers the room that is left,
// and not the code that follows a real keyboard (`ui/sheet/keyboard-cover.ts`).
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login, openSettingsItem, PHONE } from './helpers'

test.use({ hasTouch: true })

const ON_ITS_SIDE = { width: PHONE.height, height: PHONE.width }
/**
 * On a device, a keyboard of about 200 px leaves 190 px, and the sheet takes all of them. In a window, a sheet takes 85%
 * of the height, so this window gives it the same 190 px.
 */
const WITH_KEYBOARD = { width: PHONE.height, height: 224 }

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** All of it can be on the screen, and nothing covers it there. */
async function expectReachable(target: Locator): Promise<void> {
    await target.scrollIntoViewIfNeeded()
    await expect(target).toBeInViewport({ ratio: 1 })
    await target.click({ trial: true })
}

/** Without a scroll: the buttons do not move with the fields. */
async function expectButtonsInView(...targets: Locator[]): Promise<void> {
    for (const target of targets) {
        await expect(target).toBeInViewport({ ratio: 1 })
        await target.click({ trial: true })
    }
}

/** Turns the phone, and then opens the keyboard. The focus and the text of the field stay. */
async function turnWith(page: Page, field: Locator, text: string, buttons: Locator[]) {
    for (const size of [ON_ITS_SIDE, WITH_KEYBOARD]) {
        await page.setViewportSize(size)
        // One, when the sheet of a menu is gone
        await expect(page.getByTestId('sheet-handle')).toHaveCount(1)
        await expect(page.getByTestId('sheet-handle')).toBeVisible()
        await expect(field).toBeFocused()
        await expect(field).toHaveValue(text)
        await expectReachable(field)
        await expectButtonsInView(...buttons)
    }
}

test('the rule builder can be used after a turn, with a keyboard', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openSettingsItem(page, 'Rules')
    await page.setViewportSize(PHONE)
    await page.getByTestId('rule-new').click()
    const name = page.getByTestId('rule-name')
    await name.fill('Turned')
    await page.getByRole('button', { name: /^Trigger: / }).click()
    await page.getByTestId('trigger-option-core:manual').click()
    await button(page, 'add action').click()
    await page.getByTestId('action-option-core:notify').click()
    const title = page.getByTestId('rule-param-title').getByRole('textbox')
    await title.fill('Hello')

    const save = page.getByTestId('rule-builder-save')
    const cancel = button(page, 'Cancel')
    await turnWith(page, title, 'Hello', [save, cancel])
    await expectReachable(name)

    // The list of the errors takes no room from the fields
    await title.fill('')
    await save.click()
    await expect(page.getByText('Please fix the following errors:')).toHaveCount(1)
    await expect(page.getByText('Not saved. Correct the errors above.')).toBeInViewport({
        ratio: 1,
    })
    await expectReachable(title)
    await expectReachable(name)
    await expectButtonsInView(save, cancel)
    await title.fill('Hello again')

    // A refusal of the whole rule has nothing to correct
    writes.start()
    await save.click()
    await writes.refuse({ code: 'rejected', reason: 'other', message: 'Not now.' })
    await expect(page.getByText('Not saved. See the message above.')).toBeInViewport({ ratio: 1 })
    await expectReachable(page.getByText('Not now.'))
    writes.stop()

    await save.click()
    await expect(page.getByTestId('rule-builder')).toHaveCount(0)
    await expect(page.getByTestId('rule-row').filter({ hasText: 'Turned' })).toHaveCount(1)
})

test('the rail and the tab bar that a turn adds stay out of reach behind an open sheet', async ({
    page,
}) => {
    await login(page)
    await openSettingsItem(page, 'Labels')
    await page.setViewportSize(PHONE)
    await button(page, 'New label').click()
    const sheet = page.getByRole('dialog')
    const rail = page.getByTestId('nav-home')
    const tabBar = page.getByTestId('nav-more')
    const isInert = (target: Locator) =>
        target.evaluate(element => element.closest('[inert]') !== null)
    await expect(sheet).toBeVisible()
    expect(await isInert(tabBar)).toBe(true)

    await page.setViewportSize(ON_ITS_SIDE)
    await expect(rail).toBeVisible()
    expect(await isInert(rail)).toBe(true)
    expect(await isInert(sheet)).toBe(false)

    await page.setViewportSize(PHONE)
    await expect(tabBar).toBeVisible()
    expect(await isInert(tabBar)).toBe(true)
    expect(await isInert(sheet)).toBe(false)

    await page.setViewportSize(ON_ITS_SIDE)
    await button(page, 'Cancel').click()
    await expect(sheet).toHaveCount(0)
    expect(await isInert(rail)).toBe(false)
})

test('a small form can be used after a turn, with a keyboard', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Labels')
    await page.setViewportSize(PHONE)
    await button(page, 'New label').click()
    const name = page.getByRole('textbox', { name: 'Name' })
    await name.fill('Turned')
    const save = button(page, 'Save')
    const cancel = button(page, 'Cancel')
    await turnWith(page, name, 'Turned', [save, cancel])
    await expectReachable(button(page, 'White'))
    await expectReachable(page.getByRole('switch', { name: 'For everybody' }))
    await save.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('label-row-Turned')).toHaveCount(1)
})

test('the Close of a sheet is a target for a finger, and takes no room', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Labels')
    await page.setViewportSize(PHONE)
    // Both directions from the X: up is over the drag handle, left is beside the title
    for (const [dx, dy] of [
        [0, -20],
        [-20, 0],
        [20, 0],
        [0, 20],
    ]) {
        await button(page, 'New label').click()
        const close = page.getByRole('dialog').getByRole('button', { name: 'Close' })
        await expect(close).toBeInViewport({ ratio: 1 })
        // The header is its padding and the title, as with no target of a finger
        const heights = await close.evaluate(el => {
            const header = el.parentElement as HTMLElement
            const title = header.firstElementChild as HTMLElement
            return { header: header.offsetHeight, title: title.offsetHeight }
        })
        expect(heights.header).toBe(heights.title + 16)
        // It waits for the end of the way of the sheet, which comes in from below
        await close.click({ trial: true })
        const box = await close.boundingBox()
        if (!box) throw new Error('the Close has no box')
        await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)
        await expect(page.getByRole('dialog')).toHaveCount(0)
    }
})
