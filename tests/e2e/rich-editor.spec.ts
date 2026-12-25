// The rich text editor on a page of a feature, with `routes/[id].tsx` of the fixture package `notestub`. The unit tests
// beside `LazyEditor` have each rule of when an edit is saved. Here is what needs a real browser.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import { loginAs, PHONE } from './helpers'
import {
    bodyField,
    bodyOf,
    editBody,
    openNote,
    replyField,
    replyOf,
    saved,
    storedOf,
    writeBody,
} from './note-editor'

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`text typed directly before another editor opens is saved, ${layout}`, async ({
        page,
        newMember,
    }) => {
        const saves = watchSaves(page)
        await openNote(page, await newMember())
        await page.setViewportSize(viewport)
        await editBody(page)
        await page.keyboard.type('last words')
        await replyOf(page).getByTestId('note-second-read').click()

        await expect(replyField(page)).toBeFocused()
        await expect(bodyField(page)).toHaveCount(0)
        await expect(bodyOf(page)).toContainText('last words')
        await saved(saves, 'last words')
        await page.reload()
        await expect(bodyOf(page)).toContainText('last words')
    })

    test(`Escape drops the edit, and ⌘Enter saves it, ${layout}`, async ({ page, newMember }) => {
        const saves = watchSaves(page)
        await openNote(page, await newMember())
        await page.setViewportSize(viewport)
        const header = page.getByTestId('note-body-header')
        await expect(header).toHaveText('Reading')
        await writeBody(page, saves, 'The first text')

        // From a button of the page, through the handle
        await page.getByRole('button', { name: 'Write the body', exact: true }).click()
        await expect(bodyField(page)).toBeFocused()
        await expect(header).toHaveText('Editing')
        await page.keyboard.type(' and more')
        await expect(bodyField(page)).toContainText('The first text and more')
        await page.keyboard.press('Escape')
        await expect(bodyField(page)).toHaveCount(0)
        await expect(header).toHaveText('Reading')
        await expect(bodyOf(page)).toContainText('The first text')
        await expect(bodyOf(page)).not.toContainText('and more')
        await expect(storedOf(page)).toHaveText('The first text')
        await expect(page.getByTestId('editor-draft')).toHaveCount(0)
        await editBody(page)
        await expect(bodyField(page)).toHaveText('The first text')
    })
}

test('a press in the middle of a word puts the caret there', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    const word = 'Incomprehensibilities'
    await writeBody(page, saves, word)

    // The box of the word only, not of its line, so the middle of it is in the word
    const text = bodyOf(page).getByText(word, { exact: true })
    const box = await text.evaluate(element => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const { x, y, width, height } = range.getBoundingClientRect()
        return { x, y, width, height }
    })
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(bodyField(page)).toBeFocused()
    await page.keyboard.type('|')
    const [before, after] = (await bodyField(page).innerText()).trim().split('|')
    expect(before + after).toBe(word)
    expect(Math.abs(before.length - word.length / 2)).toBeLessThanOrEqual(2)
})

test('a member who is not the owner reads the note and gets no editor', async ({
    page,
    browser,
    newMember,
}) => {
    const saves = watchSaves(page)
    const path = await openNote(page, await newMember())
    await writeBody(page, saves, 'For all to read')

    const reader = await newMember()
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, reader.email, reader.password, { startAt: path })
    await expect(bodyOf(other)).toContainText('For all to read')
    await expect(other.getByRole('button', { name: 'Edit: Body', exact: true })).toHaveCount(0)
    await expect(other.getByRole('button', { name: 'Write the body' })).toHaveCount(0)
    // The same reader has an editor in the reply box. It is loaded then, so a press on the body would get it at once
    await replyOf(other).getByTestId('note-second-read').click()
    await expect(replyField(other)).toBeFocused()

    await bodyOf(other).getByText('For all to read').click()
    // The page shows what a later press did, so it had the time to show what the press on the body did
    const thumb = other.getByTestId('reaction-note-1f44d')
    await thumb.click()
    await expect(thumb).toHaveText('👍2')
    await expect(bodyField(other)).toHaveCount(0)
    // A body editor would have taken the one editor from the reply box
    await expect(replyField(other)).toHaveCount(1)
    await context.close()
})

test('⌘K makes a link of the selected text', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    await editBody(page)
    await page.keyboard.type('the plan')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+k')
    const dialog = page.getByRole('dialog', { name: 'Link', exact: true })
    await dialog.getByRole('textbox').fill('https://example.com/plan')
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    // The edit goes on: the dialog had the focus
    await expect(bodyField(page).getByRole('link', { name: 'the plan' })).toHaveAttribute(
        'href',
        'https://example.com/plan'
    )
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(bodyField(page)).toHaveCount(0)
    await saved(saves, '[the plan](https://example.com/plan)')
    await expect(storedOf(page)).toHaveText('[the plan](https://example.com/plan)')
    await expect(bodyOf(page).getByRole('link', { name: 'the plan' })).toBeVisible()
})

/** Pastes a PNG that the page draws, as a browser gives a copied picture. */
const pastePicture = (page: Page) =>
    bodyField(page).evaluate(async element => {
        const canvas = document.createElement('canvas')
        canvas.width = 40
        canvas.height = 30
        canvas.getContext('2d')?.fillRect(0, 0, 40, 30)
        const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'))
        if (blob === null) throw new Error('the canvas gave no picture')
        const clipboardData = new DataTransfer()
        clipboardData.items.add(new File([blob], 'box.png', { type: 'image/png' }))
        const init = { clipboardData, bubbles: true, cancelable: true }
        element.dispatchEvent(new ClipboardEvent('paste', init))
    })

const loadedWidth = (page: Page) =>
    bodyOf(page)
        .locator('img')
        .evaluate((img: HTMLImageElement) => img.naturalWidth)

test('a pasted picture is stored by its file, and shows after a reload', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    await editBody(page)
    await page.keyboard.type('A box')
    await pastePicture(page)
    await expect.poll(() => loadedWidth(page)).toBe(40)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(bodyField(page)).toHaveCount(0)
    await saved(saves, '/api/files/')

    await page.reload()
    await expect.poll(() => loadedWidth(page)).toBe(40)
    // The text has the id of the file only: a signed address has an end and is for one reader
    await expect(storedOf(page)).toHaveText(/!\[[^\]]*\]\(\/api\/files\/[A-Za-z0-9_-]+\)/)
    await expect(storedOf(page)).not.toContainText('http')
    await expect(storedOf(page)).not.toContainText('token')
    await expect(storedOf(page)).not.toContainText('?')
})

test('text that a reload interrupted is offered again', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    await writeBody(page, saves, 'Saved')
    await editBody(page)
    await page.keyboard.type(' and typed')
    await expect(bodyField(page)).toContainText('Saved and typed')
    await page.reload()

    const row = bodyOf(page).getByTestId('editor-draft')
    await expect(row).toContainText('You have text that is not saved.')
    await expect(bodyOf(page).getByText('Saved', { exact: true })).toBeVisible()
    await row.getByTestId('editor-draft-continue').click()
    await expect(bodyField(page)).toContainText('Saved and typed')
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(bodyField(page)).toHaveCount(0)
    await expect(storedOf(page)).toHaveText('Saved and typed')
    await expect(page.getByTestId('editor-draft')).toHaveCount(0)
})
