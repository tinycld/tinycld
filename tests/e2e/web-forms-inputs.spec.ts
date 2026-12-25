/**
 * The inputs of a form, as a visitor uses them on the public page: rules, pages, a checklist, calculated values and a
 * table. Row kinds, row keys, host cells and the edit and read modes come with a record form, which no screen has.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'
import {
    answerOfSubmit,
    publishDraft,
    sendAndWait,
    submissionsNamed,
    tabTo,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'
import {
    addColumn,
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
    select,
} from './web-forms-helpers'

/** A table with an Item (required), a Qty, a Price, a calculated Total, a toggle and a choice list. */
async function addPartsTable(page: Page, pageKey: string) {
    await addField(page, pageKey, 'table', 'Parts')
    await propControl(page, 'required').first().click()
    await addColumn(page, 'number', 'Qty')
    await addColumn(page, 'number', 'Price')
    await addColumn(page, 'computed', 'Total')
    const formula = 'form-column-formula'
    await pick(page, `${formula}-root-part`, 'mul')
    await pick(page, `${formula}-0-part`, 'field')
    await pick(page, `${formula}-1-part`, 'field')
    await pick(page, `${formula}-1-field`, 'price')
    await propControl(page, 'columns.3.decimals').fill('2')
    await addColumn(page, 'toggle', 'Done')
    await addColumn(page, 'select', 'Size')
    await properties(page).getByRole('button', { name: 'Edit column Item' }).click()
    await propControl(page, 'columns.0.required').click()
}

/** The ids of the rows of the table "parts", in their order. */
async function rowIds(form: Page): Promise<string[]> {
    const ids = await form
        .locator('[data-testid^="form-table-parts-row-"]')
        .evaluateAll(els => els.map(el => el.getAttribute('data-testid') ?? ''))
    return ids.map(id => id.replace('form-table-parts-row-', ''))
}

const cell = (form: Page, row: string, column: string) =>
    form.getByTestId(`form-table-parts-${row}-${column}`)
const menuOf = (form: Page, row: string) => form.getByTestId(`form-table-parts-menu-${row}`)

async function menuAction(form: Page, row: string, action: string) {
    await menuOf(form, row).click()
    await form.getByTestId(`form-table-parts-menu-${action}`).click()
}

/** Adds a row and waits for its first cell to take the focus, which comes after the row is drawn. */
async function addRow(form: Page): Promise<string> {
    const before = await rowIds(form)
    await form.getByTestId('form-table-parts-add').click()
    await expect.poll(async () => (await rowIds(form)).length).toBe(before.length + 1)
    const row = (await rowIds(form)).at(-1) ?? ''
    await expect(cell(form, row, 'item')).toBeFocused()
    return row
}

async function itemsOf(form: Page): Promise<string[]> {
    const rows = await rowIds(form)
    return Promise.all(rows.map(row => cell(form, row, 'item').inputValue()))
}

async function yOf(locator: Locator): Promise<number> {
    const box = await locator.boundingBox()
    if (!box) throw new Error('element has no box')
    return box.y
}

test('a checklist and a table hold what the visitor does', async ({ page, browser, server }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Parts ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    await addField(page, first, 'checklist', 'Steps done')
    await addPartsTable(page, first)
    await addField(page, first, 'computed', 'Grand total')
    await pick(page, 'form-formula-root-part', 'sumOf')
    await pick(page, 'form-formula-root-column', 'total')
    await propControl(page, 'decimals').fill('2')
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const input = (key: string) => visitor.getByTestId(`form-input-${key}`)
    const field = (key: string) => visitor.getByTestId(`form-field-${key}`)
    const send = visitor.getByTestId('form-wizard-next')

    await expect(input('grand_total')).toHaveText('0.00')
    await send.click()
    await expect(field('parts')).toContainText('Parts is required')

    const name = `Parts visitor ${Date.now()}`
    await input('name').fill(name)

    // A checklist: add, check, remove
    const composer = visitor.getByTestId('form-input-steps_done-new')
    for (const text of ['Restarted', 'Removed']) {
        await composer.fill(text)
        await composer.press('Enter')
        await expect(composer).toHaveValue('')
    }
    await visitor.getByRole('checkbox', { name: 'Restarted' }).click()
    await expect(visitor.getByRole('checkbox', { name: 'Restarted' })).toBeChecked()
    await visitor.getByRole('button', { name: 'Remove Removed' }).click()
    await expect(visitor.getByRole('checkbox', { name: 'Removed' })).toHaveCount(0)

    // A wide table is a grid: a header, and cells that are named by column and row
    await expect(visitor.getByTestId('form-table-parts-head-item')).toHaveText('Item *')
    await expect(visitor.getByTestId('form-table-parts-empty')).toBeVisible()
    const a = await addRow(visitor)
    await expect(cell(visitor, a, 'item')).toHaveAccessibleName('Item, row 1')
    await expect(visitor.getByRole('switch', { name: 'Done, row 1' })).toBeVisible()
    await expect(visitor.getByRole('radiogroup', { name: 'Size, row 1' })).toBeVisible()
    await send.click()
    await expect(field('parts')).toContainText('Item is required')
    await expect(field('parts')).not.toContainText('Parts is required')

    await cell(visitor, a, 'item').fill('Bolt')
    await cell(visitor, a, 'qty').fill('3')
    await cell(visitor, a, 'price').fill('2.5')
    await expect(cell(visitor, a, 'total')).toHaveText('7.50')
    await expect(input('grand_total')).toHaveText('7.50')

    // A moved row with no value in a cell does not take the value of its neighbor
    const b = await addRow(visitor)
    await cell(visitor, b, 'item').fill('Nut')
    await menuOf(visitor, a).click()
    await expect(visitor.getByTestId('form-table-parts-menu-up')).toBeDisabled()
    await visitor.getByTestId('form-table-parts-menu-down').click()
    await expect.poll(() => itemsOf(visitor)).toEqual(['Nut', 'Bolt'])
    await expect(menuOf(visitor, a)).toBeFocused()
    await expect(cell(visitor, b, 'qty')).toHaveValue('')
    await expect(cell(visitor, a, 'qty')).toHaveValue('3')
    // The focus stays on the button, so a keyboard user opens the menu again
    await visitor.keyboard.press('Enter')
    await expect(visitor.getByTestId('form-table-parts-menu-down')).toBeDisabled()
    await visitor.getByTestId('form-table-parts-menu-up').click()
    await expect.poll(() => itemsOf(visitor)).toEqual(['Bolt', 'Nut'])
    await expect(menuOf(visitor, a)).toBeFocused()

    // The table with no row says so under it and in the summary
    await menuAction(visitor, a, 'remove')
    await menuAction(visitor, b, 'remove')
    await expect(visitor.getByTestId('form-table-parts-add')).toBeFocused()
    await send.click()
    await expect(field('parts')).toContainText('Parts is required')
    await expect(visitor.getByText('Parts is required')).toHaveCount(2)
    const c = await addRow(visitor)
    await cell(visitor, c, 'item').fill('Washer')
    await sendAndWait(visitor)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()

    const [row] = await submissionsNamed(server, name)
    expect(row?.answers).toMatchObject({
        steps_done: [{ text: 'Restarted', done: true }],
        parts: [{ item: 'Washer' }],
    })
    expect(visitorErrors(visitor)).toEqual([])
})

test('a number and a cell that the visitor clears do not stop the send', async ({
    page,
    browser,
    server,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Cleared ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    await addField(page, first, 'number', 'Extra')
    await addPartsTable(page, first)
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const name = `Cleared visitor ${Date.now()}`
    await visitor.getByTestId('form-input-name').fill(name)
    const row = await addRow(visitor)
    await cell(visitor, row, 'item').fill('Bolt')
    for (const input of [visitor.getByTestId('form-input-extra'), cell(visitor, row, 'qty')]) {
        await input.fill('5')
        await expect(input).toHaveValue('5')
        await input.fill('')
        await expect(input).toHaveValue('')
    }
    await sendAndWait(visitor)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    const [stored] = await submissionsNamed(server, name)
    expect(stored?.answers).toMatchObject({ extra: null, parts: [{ item: 'Bolt', qty: null }] })
})

/** Presses Space, and says if the browser then scrolls the page. */
async function pressSpace(visitor: Page) {
    const scrolls = visitor.evaluate(
        () =>
            new Promise<boolean>(resolve => {
                const onKey = (event: KeyboardEvent) => resolve(!event.defaultPrevented)
                window.addEventListener('keydown', onKey, { once: true })
            })
    )
    // The browser runs what a page asked first, so the listener is there now
    await visitor.evaluate(() => {})
    await visitor.keyboard.press('Space')
    return scrolls
}

test('Space changes a checkbox and chooses a radio', async ({ page, browser, server }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Space ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    await addField(page, first, 'select', 'Shifts')
    await propControl(page, 'options.0.label').fill('Nights')
    await propControl(page, 'options.0.value').fill('nights')
    await propControl(page, 'multiple').click()
    await addField(page, first, 'select', 'Level')
    await propControl(page, 'options.0.label').fill('High')
    await propControl(page, 'options.0.value').fill('high')
    await propControl(page, 'display-radio').click()
    await addField(page, first, 'checklist', 'Tasks')
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const name = `Space visitor ${Date.now()}`
    await visitor.getByTestId('form-input-name').fill(name)
    const nights = visitor.getByRole('checkbox', { name: 'Nights' })
    await tabTo(visitor, nights)
    for (const isChecked of [true, false, true]) {
        expect(await pressSpace(visitor)).toBe(false)
        await expect(nights).toBeChecked({ checked: isChecked })
    }
    // Enter does the same, and does not send the form
    for (const isChecked of [false, true]) {
        await visitor.keyboard.press('Enter')
        await expect(nights).toBeChecked({ checked: isChecked })
    }

    const high = visitor.getByRole('radio', { name: 'High' })
    await tabTo(visitor, high)
    for (let press = 0; press < 2; press++) {
        expect(await pressSpace(visitor)).toBe(false)
        await expect(high).toBeChecked()
    }

    await visitor.getByTestId('form-input-tasks-new').fill('Pack')
    await visitor.getByTestId('form-input-tasks-new').press('Enter')
    const pack = visitor.getByRole('checkbox', { name: 'Pack' })
    await tabTo(visitor, pack)
    expect(await pressSpace(visitor)).toBe(false)
    await expect(pack).toBeChecked()

    await sendAndWait(visitor)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    const [stored] = await submissionsNamed(server, name)
    expect(stored?.answers).toMatchObject({
        shifts: ['nights'],
        level: 'high',
        tasks: [{ text: 'Pack', done: true }],
    })
})

test('rules and pages hold what the visitor does', async ({ page, browser, server }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Inputs ${Date.now()}`)
    const [first] = await pageKeys(page)

    await addField(page, first, 'text', 'Name')
    await propControl(page, 'required').click()
    await propControl(page, 'description').fill('Your full name')
    await addField(page, first, 'select', 'Severity')
    await propControl(page, 'options.0.label').fill('Low')
    await propControl(page, 'options.0.value').fill('low')
    await properties(page).getByTestId('form-option-add').click()
    await propControl(page, 'options.1.label').fill('High')
    await propControl(page, 'options.1.value').fill('high')
    await addField(page, first, 'text', 'Notes')
    await addField(page, first, 'text', 'Extra')
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, second] = await pageKeys(page)
    await addField(page, second, 'text', 'Comment')
    await select(page, 'name', 'Name')

    // High severity requires Comment and writes Notes; the name "secret" hides Extra
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'severity')
    await page.getByTestId('form-cond-value-0-0-high').click()
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'comment')
    await pick(page, 'form-action-kind-0-0', 'require')
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-1', 'notes')
    await pick(page, 'form-action-kind-0-1', 'set_value')
    await page.getByTestId('form-action-value-0-1').fill('escalated')
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-1').click()
    await pick(page, 'form-cond-field-1-0', 'name')
    await page.getByRole('textbox', { name: 'Condition value' }).last().fill('secret')
    await page.getByTestId('form-action-add-1').click()
    await pick(page, 'form-action-target-1-0', 'extra')
    await pick(page, 'form-action-kind-1-0', 'hide')
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const input = (key: string) => visitor.getByTestId(`form-input-${key}`)
    const field = (key: string) => visitor.getByTestId(`form-field-${key}`)
    const next = visitor.getByTestId('form-wizard-next')

    // Next stays on a page with an error: under the field, after its description, and in the summary
    await expect(visitor.getByTestId('form-wizard-steps')).toBeVisible()
    // The steps show the title of the page, so its heading is for a screen reader only: the title shows one time
    const heading = await visitor.getByTestId('form-wizard-page-title').boundingBox()
    expect(heading?.width).toBeLessThanOrEqual(1)
    await expect(field('comment')).toHaveCount(0)
    await next.click()
    await expect(visitor.getByText('Please fix the following errors:')).toBeVisible()
    const error = visitor.getByTestId('form-field-name-error')
    await expect(error).toBeVisible()
    const description = field('name').getByText('Your full name')
    expect(await yOf(description)).toBeGreaterThan(await yOf(input('name')))
    expect(await yOf(error)).toBeGreaterThan(await yOf(description))

    // A hidden field leaves the page and keeps its value
    const name = `Inputs visitor ${Date.now()}`
    await input('extra').fill('kept')
    await input('name').fill('secret')
    await expect(field('extra')).toHaveCount(0)
    await input('name').fill(name)
    await expect(input('extra')).toHaveValue('kept')

    await input('severity').getByLabel('Severity: Choose…').click()
    await visitor.getByRole('menuitem', { name: 'High', exact: true }).click()
    await expect(input('notes')).toHaveValue('escalated')

    // Enter in a line goes to the next page, Back returns with the values
    await input('name').press('Enter')
    await expect(field('comment')).toBeVisible()
    await expect(field('comment').getByText('*', { exact: true })).toBeVisible()
    await visitor.getByTestId('form-wizard-back').click()
    await expect(input('name')).toHaveValue(name)
    await expect(field('comment')).toHaveCount(0)
    await next.click()
    await input('comment').fill('done')
    const answer = answerOfSubmit(visitor)
    await input('comment').press('Enter')
    await answer
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()

    const [row] = await submissionsNamed(server, name)
    expect(row?.answers).toMatchObject({
        notes: 'escalated',
        extra: 'kept',
        comment: 'done',
    })
    expect(visitorErrors(visitor)).toEqual([])
})

test('each empty required cell of a row says so with the name of its column', async ({
    page,
    browser,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Cells ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addPartsTable(page, first)
    await properties(page).getByRole('button', { name: 'Edit column Qty' }).click()
    await propControl(page, 'columns.1.required').click()
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page))
    await addRow(visitor)
    await visitor.getByTestId('form-wizard-next').click()
    const parts = visitor.getByTestId('form-field-parts')
    await expect(parts).toContainText('Item is required')
    await expect(parts).toContainText('Qty is required')
    // No text of the schema library reaches the visitor
    await expect(visitor.locator('body')).not.toContainText(/expected/i)
})

test('on a phone a table is cards, and each row action puts the focus on its place', async ({
    page,
    browser,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Cards ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addPartsTable(page, first)
    await saveForm(page)

    const visitor = await visitAnonymously(browser, await publishDraft(page), PHONE, {
        hasTouch: true,
        isMobile: true,
    })
    // A form of one page has no steps
    await expect(visitor.getByTestId('form-wizard-steps')).toHaveCount(0)
    const a = await addRow(visitor)
    await expect(visitor.getByTestId('form-table-parts-cards')).toBeVisible()
    await expect(visitor.getByTestId('form-table-parts-head-item')).toHaveCount(0)
    const card = visitor.getByTestId(`form-table-parts-row-${a}`)
    await expect(card.getByText('Item *', { exact: true })).toBeVisible()
    for (const control of [menuOf(visitor, a), visitor.getByTestId('form-table-parts-add')]) {
        const box = await control.boundingBox()
        expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await cell(visitor, a, 'item').fill('A')

    await menuAction(visitor, a, 'insert-below')
    await expect.poll(async () => (await rowIds(visitor)).length).toBe(2)
    const [, b] = await rowIds(visitor)
    await expect(cell(visitor, b, 'item')).toBeFocused()
    await cell(visitor, b, 'item').fill('B')

    await menuAction(visitor, a, 'insert-above')
    await expect.poll(async () => (await rowIds(visitor)).length).toBe(3)
    const [c] = await rowIds(visitor)
    await expect(cell(visitor, c, 'item')).toBeFocused()
    await cell(visitor, c, 'item').fill('C')

    await menuAction(visitor, c, 'down')
    await expect.poll(() => itemsOf(visitor)).toEqual(['A', 'C', 'B'])
    await expect(menuOf(visitor, c)).toBeFocused()

    await menuAction(visitor, c, 'up')
    await expect.poll(() => itemsOf(visitor)).toEqual(['C', 'A', 'B'])
    await expect(menuOf(visitor, c)).toBeFocused()

    await menuAction(visitor, a, 'duplicate')
    await expect.poll(() => itemsOf(visitor)).toEqual(['C', 'A', 'A', 'B'])
    const copy = (await rowIds(visitor))[2]
    await expect(menuOf(visitor, copy)).toBeFocused()

    // Remove goes to the next row, then to the one before, then to Add row
    await menuAction(visitor, copy, 'remove')
    await expect(menuOf(visitor, b)).toBeFocused()
    await menuAction(visitor, b, 'remove')
    await expect(menuOf(visitor, a)).toBeFocused()
    await menuAction(visitor, a, 'remove')
    await menuAction(visitor, c, 'remove')
    await expect(visitor.getByTestId('form-table-parts-add')).toBeFocused()
    expect(visitorErrors(visitor)).toEqual([])
})
