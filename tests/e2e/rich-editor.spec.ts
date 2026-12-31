// The rich text editor on a page of a feature, with `routes/[id].tsx` of the fixture package `notestub`. The unit tests
// beside `LazyEditor` have each rule of when an edit is saved. Here is what needs a real browser.
import type { Locator, Page } from '@playwright/test'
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
        // A row comes late, from the copy on the device. A new load reads that copy before it shows the text
        await page.reload()
        await expect(bodyOf(page)).toContainText('The first text')
        await expect(page.getByTestId('editor-draft')).toHaveCount(0)
        await editBody(page)
        await expect(bodyField(page)).toHaveText('The first text')
    })
}

// A paragraph, and a quote, which has a space of its own around it and in it. `marker-box.test.ts` has the other kinds of
// a first block. The second Enter leaves the quote.
for (const { kind, mark, enters } of [
    { kind: 'paragraph', mark: '', enters: 1 },
    { kind: 'quote', mark: '> ', enters: 2 },
]) {
    test(`the text does not move when the edit opens, ${kind}`, async ({ page, newMember }) => {
        const saves = watchSaves(page)
        await openNote(page, await newMember())
        await editBody(page)
        await page.keyboard.type(`${mark}The first text`)
        for (let enter = 0; enter < enters; enter += 1) await page.keyboard.press('Enter')
        await page.keyboard.type('The next text')
        await page.keyboard.press('ControlOrMeta+Enter')
        await expect(bodyField(page)).toHaveCount(0)
        await saved(saves, 'The next text')
        // The place of the letters, not of their element: the two views have other elements around the text
        const placeOfLetters = (element: Element) => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const { x, y } = range.getBoundingClientRect()
            return { x, y }
        }
        const texts = ['The first text', 'The next text']
        const placesIn = (view: Locator) =>
            Promise.all(
                texts.map(text => view.getByText(text, { exact: true }).evaluate(placeOfLetters))
            )
        // A font that comes later moves the letters
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        const read = await placesIn(bodyOf(page))

        await editBody(page)
        // The toolbar and the editor take their places some frames after the focus
        await expect.poll(() => placesIn(bodyField(page))).toEqual(read)
    })
}

test('a press in the middle of a word puts the caret there', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    const word = 'Incomprehensibilities'
    await writeBody(page, saves, word)

    // Where the letter in the middle starts. The letters have other widths in another font, so the middle of the word in
    // pixels can be some letters away from it.
    const middle = Math.floor(word.length / 2)
    const text = bodyOf(page).getByText(word, { exact: true })
    const start = await text.evaluate((element, index) => {
        const letters = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()
        if (letters === null) throw new Error('The word has no text')
        const range = document.createRange()
        range.setStart(letters, index)
        range.setEnd(letters, index + 1)
        const { x, y, height } = range.getBoundingClientRect()
        return { x, y: y + height / 2 }
    }, middle)
    await page.mouse.click(start.x, start.y)
    await expect(bodyField(page)).toBeFocused()
    await page.keyboard.type('|')
    await expect(bodyField(page)).toHaveText(`${word.slice(0, middle)}|${word.slice(middle)}`)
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

test('Apply keeps an address that did not change, and an empty one removes the link', async ({
    page,
    newMember,
}) => {
    await openNote(page, await newMember())
    await editBody(page)
    await page.keyboard.type('see plan')
    for (let letter = 0; letter < 'plan'.length; letter += 1) {
        await page.keyboard.press('Shift+ArrowLeft')
    }
    const dialog = page.getByRole('dialog', { name: 'Link', exact: true })
    const apply = dialog.getByRole('button', { name: 'Apply', exact: true })
    const links = bodyField(page).getByRole('link')
    await page.keyboard.press('ControlOrMeta+k')
    await dialog.getByRole('textbox').fill('https://example.com/plan')
    await apply.click()
    await expect(links).toHaveText(['plan'])
    // The dialog gives the focus back when it is gone
    await expect(dialog).toHaveCount(0)
    await expect(bodyField(page)).toBeFocused()

    // A selection that is only in part the link: its address is in the dialog
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+k')
    await expect(dialog.getByRole('textbox')).toHaveValue('https://example.com/plan')
    await apply.click()
    await expect(dialog).toHaveCount(0)
    await expect(links).toHaveText(['plan'])
    await expect(bodyField(page)).toBeFocused()

    await page.keyboard.press('ControlOrMeta+k')
    await dialog.getByRole('textbox').fill('')
    await apply.click()
    await expect(links).toHaveCount(0)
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
