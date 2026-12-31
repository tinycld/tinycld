// What is around an editor: the toolbar that folds, the emoji picker with its reaction chips, and the avatars of the
// people in a room. The page is `routes/[id].tsx` of the fixture package `notestub`.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import { layoutSizeOf, PHONE } from './helpers'
import { bodyField, editBody, openNote, saved, storedOf } from './note-editor'

const WIDE = { width: 1280, height: 720 }
const FORMAT = [
    'Bold',
    'Italic',
    'Underline',
    'Bullet list',
    'Numbered list',
    'Blockquote',
    'Link',
    'Code',
    'Heading',
    'Undo',
]

/** The buttons of the toolbar of the page, before its Export. */
const ACTIONS = ['Pin', 'Copy', 'Print', 'Share', 'Star', 'Move']

const toolbarOf = (area: Locator) => area.getByTestId('toolbar')
const moreOf = (toolbar: Locator) => toolbar.getByTestId('toolbar-more-button')

/** Waits until the toolbar has the items for the width that it has now. */
async function fitted(toolbar: Locator): Promise<void> {
    const row = toolbar.getByTestId('toolbar-row')
    const isForThisWidth = (element: Element) =>
        element instanceof HTMLElement &&
        element.getAttribute('data-fit-width') === String(element.offsetWidth)
    await expect.poll(() => row.evaluate(isForThisWidth)).toBe(true)
}

/** The rows of the menu that is open. */
const menuRows = (page: Page) => page.getByRole('menuitem')

async function namesInRow(toolbar: Locator, names: string[]): Promise<string[]> {
    const shown: string[] = []
    for (const name of names) {
        const button = toolbar.getByRole('button', { name, exact: true })
        if ((await button.count()) > 0) shown.push(name)
    }
    return shown
}

test('a wide toolbar shows each button, and a narrow one has the rest in its menu', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    await openNote(page, await newMember())
    await page.setViewportSize(WIDE)
    await editBody(page)
    const toolbar = toolbarOf(page.getByTestId('note-body'))
    await fitted(toolbar)
    for (const name of [...FORMAT, 'Save', 'Cancel']) {
        await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect(moreOf(toolbar)).toHaveCount(0)
    await page.keyboard.type('some words')

    await page.setViewportSize(PHONE)
    await expect(moreOf(toolbar)).toBeVisible()
    await fitted(toolbar)
    // Save and Cancel are at the right edge, and never go in the menu
    for (const name of ['Save', 'Cancel']) {
        await expect(toolbar.getByRole('button', { name, exact: true })).toBeInViewport()
    }
    const inRow = await namesInRow(toolbar, FORMAT)
    await moreOf(toolbar).click()
    // Each button that is not in the row, in the order of the toolbar
    expect(inRow).toEqual(FORMAT.slice(0, inRow.length))
    const inMenu = FORMAT.slice(inRow.length)
    expect(inMenu).toContain('Code')
    expect(inMenu).toContain('Heading')
    await expect(menuRows(page)).toHaveText(inMenu)

    // The menu takes the focus, and the selection of the editor stays
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitem')).toHaveCount(0)
    await bodyField(page).click()
    await page.keyboard.press('ControlOrMeta+a')
    await moreOf(toolbar).click()
    await page.getByRole('menuitem', { name: 'Heading', exact: true }).click()
    await expect(bodyField(page).getByRole('heading', { name: 'some words' })).toBeVisible()
    await toolbar.getByRole('button', { name: 'Save', exact: true }).click()
    await saved(saves, '## some words')
    await expect(storedOf(page)).toHaveText('## some words')

    await page.setViewportSize(WIDE)
    await editBody(page)
    await fitted(toolbar)
    await expect(moreOf(toolbar)).toHaveCount(0)
})

test.describe('with a finger on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('each format button is large enough, and the page does not scroll sideways', async ({
        page,
        newMember,
    }) => {
        await openNote(page, await newMember())
        await editBody(page)
        const toolbar = toolbarOf(page.getByTestId('note-body'))
        await fitted(toolbar)
        await expect(moreOf(toolbar)).toBeVisible()
        const inRow = await namesInRow(toolbar, FORMAT)
        expect(inRow).toContain('Bold')
        for (const name of inRow) {
            const button = toolbar.getByRole('button', { name, exact: true })
            const { width, height } = await layoutSizeOf(button)
            expect(Math.min(width, height), name).toBeGreaterThanOrEqual(44)
        }
        const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth)
        expect(await pageWidth()).toBeLessThanOrEqual(PHONE.width)
    })
})

test('a title stays in its row, and the menu has its own rows below the folded ones', async ({
    page,
    newMember,
}) => {
    await openNote(page, await newMember())
    await page.setViewportSize(WIDE)
    const toolbar = toolbarOf(page.getByTestId('note-actions'))
    const title = toolbar.getByText('All that you can do with this note')
    await fitted(toolbar)
    for (const name of [...ACTIONS, 'Export']) {
        await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await moreOf(toolbar).click()
    await expect(menuRows(page)).toHaveText(['Archive'])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitem')).toHaveCount(0)

    await page.setViewportSize(PHONE)
    await expect(toolbar.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0)
    await fitted(toolbar)
    await expect(title).toBeInViewport()
    // A title can become narrower, down to its limit
    const slot = await layoutSizeOf(toolbar.getByTestId('toolbar-item-title'))
    expect(slot.width).toBeGreaterThanOrEqual(80)
    const inRow = await namesInRow(toolbar, ACTIONS)
    await moreOf(toolbar).click()
    const folded = ACTIONS.filter(name => !inRow.includes(name))
    // The rows of the folded Export are rows of this menu, and not of a menu in it
    await expect(menuRows(page)).toHaveText([...folded, 'Download PDF', 'Download CSV', 'Archive'])
    await page.getByRole('menuitem', { name: 'Download CSV', exact: true }).click()
    await expect(page.getByTestId('note-action')).toHaveText('Download CSV')
})

test('the emoji picker adds a reaction, and the chip says who reacted', async ({
    page,
    newMember,
}) => {
    await openNote(page, await newMember())
    const thumb = page.getByTestId('reaction-note-1f44d')
    await expect(thumb).toHaveText('👍1')
    await thumb.hover()
    await expect(page.getByText('Kim reacted 👍', { exact: true })).toBeVisible()
    await thumb.click()
    await expect(thumb).toHaveText('👍2')
    await expect(thumb).toHaveAccessibleName('You and Kim reacted 👍')
    await expect(thumb).toHaveAttribute('aria-pressed', 'true')

    await page.getByTestId('reaction-add').click()
    await page.getByTestId('emoji-search').fill('rocket')
    await page.getByTestId('emoji-pick-1f680').click()
    await expect(page.getByTestId('emoji-search')).toHaveCount(0)
    const rocket = page.getByTestId('reaction-note-1f680')
    await expect(rocket).toHaveText('🚀1')
    await expect(rocket).toHaveAccessibleName('You reacted 🚀')
    await rocket.click()
    await expect(rocket).toHaveCount(0)
})

test('the avatars of the people overlap, and the others are a number', async ({
    page,
    newMember,
}) => {
    await openNote(page, await newMember())
    const stack = page.getByTestId('note-people')
    await expect(stack.getByTestId(/^note-people-item-/)).toHaveCount(4)
    await expect(stack.getByTestId('note-people-overflow')).toHaveText('+2')
    const first = await stack.getByTestId('note-people-item-0').boundingBox()
    const second = await stack.getByTestId('note-people-item-1').boundingBox()
    if (first === null || second === null) throw new Error('an avatar is not on the page')
    expect(second.x).toBeGreaterThan(first.x)
    expect(second.x).toBeLessThan(first.x + first.width)

    // The same people, from a room. Its order is that of the ids of the clients, which are random: four initials.
    await expect(page.getByTestId('note-room')).toHaveText(/^([A-Z]{2}){4}\+2$/)
    // With nobody, there is nothing
    await expect(page.getByTestId('note-nobody')).toBeEmpty()
})
