// An open record form while things change under it: two persons who edit the lines of one order, and another record in the
// same form. The page is `/a/formsstub` of the fixture package, which saves with a button.
import type { Locator, Page } from '@playwright/test'
import {
    addLine,
    cell,
    createOrder,
    openOrder,
    pickItem,
    rowIds,
    rowMenu,
    saveOrder,
    startOrder,
    uniqueRecord,
} from './forms-helpers'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login, navigateToPackage, PHONE, signInAsCollaborator } from './helpers'

const LAYOUTS = [
    { layout: 'in a wide window', viewport: undefined },
    { layout: 'on a phone', viewport: PHONE },
]

/** An order of two lines of widgets, open for two persons. `page` is the one who types. */
async function openForTwo(page: Page, viewport: typeof PHONE | undefined) {
    const name = uniqueRecord('Shared order')
    await login(page)
    await navigateToPackage(page, 'formsstub')
    await startOrder(page, name)
    const lines = [await addLine(page), await addLine(page)] as const
    for (const line of lines) {
        await pickItem(page, line, 'widget')
        await cell(page, line, 'qty').fill('1')
    }
    await createOrder(page)
    const second = await signInAsCollaborator(page, { startAt: '/a/formsstub' })
    const other = second.page
    if (viewport) {
        await page.setViewportSize(viewport)
        await other.setViewportSize(viewport)
    }
    await openOrder(page, name)
    await openOrder(other, name)
    return { name, lines, other, close: second.close }
}

const caretOf = (target: Locator) =>
    target.evaluate(element => (element as HTMLInputElement).selectionStart)

/** Types two characters in the cell, and puts the caret between them. */
async function typeAndStepBack(page: Page, target: Locator, text: string) {
    await target.fill(text)
    // Not Home: on a Mac it scrolls the page
    await page.keyboard.press('ArrowLeft')
    expect(await caretOf(target)).toBe(1)
}

async function expectStillTypingIn(target: Locator, value: string) {
    await expect(target).toBeFocused()
    await expect(target).toHaveValue(value)
    expect(await caretOf(target)).toBe(1)
}

/** What the server has, as a new load of the page shows it. */
async function expectStored(page: Page, name: string, rows: string[], quantities: string[]) {
    await page.reload()
    await openOrder(page, name)
    await expect.poll(() => rowIds(page)).toEqual(rows)
    for (const [index, row] of rows.entries())
        await expect(cell(page, row, 'qty')).toHaveValue(quantities[index] ?? '')
}

for (const { layout, viewport } of LAYOUTS) {
    test.describe(`two persons edit the lines of one order, ${layout}`, () => {
        test('a line that the other person inserts before the edited one leaves the caret', async ({
            page,
        }) => {
            const { name, lines, other, close } = await openForTwo(page, viewport)
            const [first, edited] = lines
            const qty = cell(page, edited, 'qty')
            await typeAndStepBack(page, qty, '12')

            await rowMenu(other, edited, 'insert-above')
            await expect.poll(async () => (await rowIds(other)).length).toBe(3)
            const inserted = (await rowIds(other)).find(id => id !== first && id !== edited) ?? ''
            await pickItem(other, inserted, 'gadget')
            await cell(other, inserted, 'qty').fill('5')
            await saveOrder(other)

            await expect.poll(() => rowIds(page)).toEqual([first, inserted, edited])
            await expectStillTypingIn(qty, '12')
            await page.keyboard.type('3')
            await expect(qty).toHaveValue('132')
            await saveOrder(page)
            await expectStored(page, name, [first, inserted, edited], ['1', '5', '132'])
            await close()
        })

        test('a cell that both change shows the other value, and the save keeps the typed one', async ({
            page,
        }) => {
            const { name, lines, other, close } = await openForTwo(page, viewport)
            const [first, second] = lines
            const qty = cell(page, first, 'qty')
            await typeAndStepBack(page, qty, '70')

            await cell(other, first, 'qty').fill('3')
            await saveOrder(other)

            await expect(page.getByTestId(`form-table-lines-note-${first}-qty`)).toContainText(
                'Another person changed this to 3'
            )
            await expectStillTypingIn(qty, '70')
            await saveOrder(page)
            await expect(cell(other, first, 'qty')).toHaveValue('70')
            await expectStored(page, name, [first, second], ['70', '1'])
            await close()
        })

        test('an edited line that the other person removes stays, and a save adds it again', async ({
            page,
        }) => {
            const { name, lines, other, close } = await openForTwo(page, viewport)
            const [first, edited] = lines
            const qty = cell(page, edited, 'qty')
            await typeAndStepBack(page, qty, '45')

            await rowMenu(other, edited, 'remove')
            await saveOrder(other)

            await expect(page.getByTestId(`form-table-lines-note-${edited}`)).toContainText(
                'Another person removed this line. A save adds it again.'
            )
            await expect.poll(() => rowIds(page)).toEqual([first, edited])
            await expectStillTypingIn(qty, '45')
            await saveOrder(page)
            await expect.poll(() => rowIds(other)).toEqual([first, edited])
            await expectStored(page, name, [first, edited], ['1', '45'])
            await close()
        })
    })
}

const NO_ANSWER = 'The server did not answer. Your change may be saved: look before you try again.'

for (const { lost, isStored } of [
    { lost: 'answer', isStored: true },
    { lost: 'save', isStored: false },
]) {
    test(`lines that the user changes after a lost ${lost} of a new order are saved`, async ({
        page,
    }) => {
        const writes = await holdWrites(page)
        const name = uniqueRecord(`Lost ${lost}`)
        await login(page)
        await navigateToPackage(page, 'formsstub')
        await startOrder(page, name)
        const kept = await addLine(page)
        await pickItem(page, kept, 'widget')
        await cell(page, kept, 'qty').fill('1')
        const removed = await addLine(page)
        await pickItem(page, removed, 'widget')
        await cell(page, removed, 'qty').fill('1')

        writes.start()
        await page.getByTestId('formsstub-order-create').click()
        if (isStored) await writes.loseAnswer()
        else await writes.loseWrite()
        writes.stop()
        await expect(page.getByText(NO_ANSWER)).toBeVisible()

        await cell(page, kept, 'qty').fill('2')
        await rowMenu(page, removed, 'remove')
        const added = await addLine(page)
        await pickItem(page, added, 'gadget')
        await cell(page, added, 'qty').fill('5')
        await createOrder(page)

        await expectStored(page, name, [kept, added], ['2', '5'])
    })
}

async function orderWithLine(page: Page, name: string, quantity: string) {
    await startOrder(page, name)
    const line = await addLine(page)
    await pickItem(page, line, 'widget')
    await cell(page, line, 'qty').fill(quantity)
    await createOrder(page)
    return line
}

test('another record in the open form shows its own values, and asks about typed ones', async ({
    page,
}) => {
    const one = uniqueRecord('First order')
    const two = uniqueRecord('Second order')
    await login(page)
    await navigateToPackage(page, 'formsstub')
    const lineOfOne = await orderWithLine(page, one, '2')
    const lineOfTwo = await orderWithLine(page, two, '4')
    const list = page.getByTestId('formsstub-order-list')
    const nameInput = page.getByTestId('form-input-name')
    const question = page.getByText('Discard changes?', { exact: true })

    // With nothing typed, the other record comes with no question
    await openOrder(page, one)
    await openOrder(page, two)
    await expect.poll(() => rowIds(page)).toEqual([lineOfTwo])
    await expect(cell(page, lineOfTwo, 'qty')).toHaveValue('4')
    await expect(question).toHaveCount(0)

    await cell(page, lineOfTwo, 'qty').fill('9')
    await list.getByText(one, { exact: true }).click()
    await expect(question).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(cell(page, lineOfTwo, 'qty')).toHaveValue('9')
    await expect(nameInput).toHaveValue(two)

    await list.getByText(one, { exact: true }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(nameInput).toHaveValue(one)
    await expect.poll(() => rowIds(page)).toEqual([lineOfOne])
    await expect(cell(page, lineOfOne, 'qty')).toHaveValue('2')
    // Nothing of the second order goes with a save of the first one
    await nameInput.fill(`${one} changed`)
    await saveOrder(page)

    await openOrder(page, two)
    await expect(cell(page, lineOfTwo, 'qty')).toHaveValue('4')
})
