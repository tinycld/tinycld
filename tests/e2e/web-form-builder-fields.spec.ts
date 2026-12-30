// The parts of the builder of forms: the canvas, the panel of a field, table columns, formulas, defaults, rules and the
// preview. `web-form-builder.spec.ts` holds the list, the save and the leave guard. The host of core has no built-in
// field, so what only a built-in field can show is not here.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'
import {
    addColumn,
    addField,
    canvas,
    columnOrder,
    createForm,
    fieldOrder,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
    select,
    watchErrors,
} from './web-forms-helpers'

let errors: string[]

test.beforeEach(({ page }) => {
    errors = watchErrors(page)
})

test.afterEach(() => expect(errors).toEqual([]))

/** A new form of this test, in the editor. Gives the key of its one page. */
async function newForm(page: Page, prefix: string): Promise<string> {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `${prefix} ${test.info().workerIndex}-${Date.now()}`)
    const [firstPage] = await pageKeys(page)
    return firstPage
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Picks how a field starts. The items of this menu do not carry the name of its chip. */
async function pickDefault(page: Page, id: string) {
    await page.getByTestId('form-default-mode').click()
    await page.getByTestId(`form-default-${id}`).click()
}

interface Insets {
    top: number
    right: number
    bottom: number
    left: number
}

/** Waits until no part of `target` is below the notch or a system bar. */
async function expectClearOf(
    target: Locator,
    window: { width: number; height: number },
    { top, right, bottom, left }: Insets
) {
    await expect(async () => {
        const box = await target.boundingBox()
        if (box === null) throw new Error('not on the screen')
        expect(box.y).toBeGreaterThanOrEqual(top)
        expect(box.x).toBeGreaterThanOrEqual(left)
        expect(box.x + box.width).toBeLessThanOrEqual(window.width - right)
        expect(box.y + box.height).toBeLessThanOrEqual(window.height - bottom)
    }).toPass()
}

test('adds, moves and deletes fields, and keeps the key of a field', async ({ page }) => {
    const firstPage = await newForm(page, 'Fields')

    // A cancelled label adds nothing
    await page.getByTestId(`form-add-field-${firstPage}`).click()
    await page.getByTestId('form-kind-text').click()
    await expect(page.getByRole('textbox', { name: 'Field label', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    expect(await fieldOrder(page, firstPage)).toEqual([])

    await addField(page, firstPage, 'text', 'First')
    await addField(page, firstPage, 'select', 'Severity')
    await addField(page, firstPage, 'text', 'Last')
    await expect(button(page, 'Drag First')).toBeVisible()

    // Page, Move up and Move down of the panel
    await select(page, 'first', 'First')
    await expect(properties(page).getByTestId('form-prop-move-up')).toBeDisabled()
    await properties(page).getByTestId('form-prop-move-down').click()
    await expect.poll(() => fieldOrder(page, firstPage)).toEqual(['severity', 'first', 'last'])
    await properties(page).getByTestId('form-prop-move-down').click()
    await expect(properties(page).getByTestId('form-prop-move-down')).toBeDisabled()
    await properties(page).getByTestId('form-prop-move-up').click()
    await expect.poll(() => fieldOrder(page, firstPage)).toEqual(['severity', 'first', 'last'])

    // A new label keeps the key
    await select(page, 'severity', 'Severity')
    await expect(properties(page).getByTestId('form-prop-kind')).toContainText('Choice list')
    await propControl(page, 'label').first().fill('Impact')
    await expect(canvas(page).getByTestId('form-field-severity')).toContainText('Impact')
    await expect(properties(page).getByTestId('form-prop-key')).toContainText('severity')

    // Options: a free value, the order, and the name of each button
    await propControl(page, 'options.0.value').fill('option_2')
    await properties(page).getByTestId('form-option-add').click()
    await properties(page).getByTestId('form-option-add').click()
    await expect(propControl(page, 'options.1.value')).toHaveValue('option_1')
    await expect(propControl(page, 'options.2.value')).toHaveValue('option_3')
    await expect(properties(page).getByTestId('form-option-add')).toBeFocused()
    await button(page, 'Move option Option 1 down').first().click()
    await expect(propControl(page, 'options.0.value')).toHaveValue('option_1')
    await expect(button(page, 'Remove option Option 3')).toBeVisible()

    // A draft that is not valid keeps the last canvas
    await propControl(page, 'options.0.value').fill('')
    await expect(canvas(page).getByTestId('form-field-severity')).toBeVisible()
    // The save refuses it, and brings the user to it
    await page.getByTestId('form-save').click()
    await expect(propControl(page, 'options.0.value')).toBeFocused()
    await expect(propControl(page, 'options.0.value')).toBeInViewport({ ratio: 1 })
    await propControl(page, 'options.0.value').fill('option_1')

    // A drop on the place of the field changes nothing
    await saveForm(page)
    const handle = await page.getByTestId('form-handle-last').boundingBox()
    if (!handle) throw new Error('no handle')
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + handle.width / 2 + 24, handle.y + handle.height / 2, {
        steps: 4,
    })
    // The drag did start: without this, a drag that never began would pass too
    await expect(page.getByTestId('form-drag-ghost')).toBeVisible()
    await page.mouse.up()
    await expect(page.getByTestId('form-save')).toBeDisabled()

    // A page with a field cannot go. An empty title is not a title
    await expect(page.getByTestId(`form-page-delete-${firstPage}`)).toBeDisabled()
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, secondPage] = await pageKeys(page)
    const title = page.getByTestId(`form-page-title-${secondPage}`)
    const before = await title.inputValue()
    await title.fill('')
    await title.press('Enter')
    await expect(title).toHaveValue(before)
    await page.getByTestId(`form-page-delete-${secondPage}`).click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(1)

    // Delete asks, names what goes with the field, and closes the panel
    await select(page, 'severity', 'Impact')
    await pickDefault(page, 'literal')
    await page.getByTestId('form-default-option-option_1').click()
    await properties(page).getByTestId('form-prop-delete').click()
    await expect(
        page.getByText(
            'Stored values stay in the records, hidden. This also removes its default.',
            {
                exact: true,
            }
        )
    ).toBeVisible()
    await button(page, 'Delete').click()
    await expect(canvas(page).getByTestId('form-field-severity')).toHaveCount(0)
    await expect(properties(page)).toHaveCount(0)

    // The close button of the panel, and no panel on the Rules tab
    await select(page, 'first', 'First')
    await page.getByTestId('form-panel-close').click()
    await expect(properties(page)).toHaveCount(0)
    await select(page, 'first', 'First')
    await page.getByTestId('form-tab-rules').click()
    await expect(properties(page)).toHaveCount(0)
})

test('sets the default and the bounds of a field', async ({ page }) => {
    const firstPage = await newForm(page, 'Defaults')
    await addField(page, firstPage, 'date', 'Due')
    await addField(page, firstPage, 'toggle', 'Flag')
    await addField(page, firstPage, 'number', 'Count')
    const mode = page.getByTestId('form-default-mode')
    const value = page.getByTestId('form-default-value')

    await select(page, 'due', 'Due')
    await pickDefault(page, 'today')
    await expect(mode).toHaveText('Today')
    await pickDefault(page, 'today_plus')
    const days = page.getByTestId('form-default-days')
    await days.fill('')
    await expect(days).toHaveValue('')
    await days.fill('3')
    await pickDefault(page, 'literal')
    await value.fill('soon')
    await expect(page.getByText('Use YYYY-MM-DD', { exact: true })).toHaveCount(0)
    await value.blur()
    await expect(page.getByText('Use YYYY-MM-DD', { exact: true })).toBeVisible()
    await value.fill('2026-01-31')
    await value.blur()
    await expect(page.getByText('Use YYYY-MM-DD', { exact: true })).toHaveCount(0)
    await pickDefault(page, 'none')
    await expect(mode).toHaveText('No default')
    await expect(value).toHaveCount(0)

    await select(page, 'flag', 'Flag')
    await pickDefault(page, 'on')
    await expect(mode).toHaveText('On')
    await expect(value).toHaveCount(0)

    await select(page, 'count', 'Count')
    await propControl(page, 'min').fill('0.5')
    await propControl(page, 'max').fill('9.75')
    await propControl(page, 'step').fill('0.25')
    await pickDefault(page, 'literal')
    await value.fill('abc')
    await value.blur()
    await expect(page.getByText('Count default must be a number', { exact: true })).toBeVisible()
    await value.fill('1.5')
    await value.blur()
    await saveForm(page)

    await page.reload()
    await select(page, 'count', 'Count')
    await expect(value).toHaveValue('1.5')
    await expect(propControl(page, 'min')).toHaveValue('0.5')
    await expect(propControl(page, 'max')).toHaveValue('9.75')
    await expect(propControl(page, 'step')).toHaveValue('0.25')
})

test('changes, names and removes the columns of a table', async ({ page }) => {
    const firstPage = await newForm(page, 'Columns')
    await addField(page, firstPage, 'table', 'Parts')
    const settings = properties(page).getByTestId('form-column-settings')

    await addColumn(page, 'number', 'Qty')
    await addColumn(page, 'number', 'Price')
    await addColumn(page, 'computed', 'Total')
    await addColumn(page, 'text', 'ID')
    await expect.poll(() => columnOrder(page)).toEqual(['item', 'qty', 'price', 'total', 'id_2'])

    // A column opens and closes. A new label keeps the key
    await button(page, 'Edit column Total').click()
    await expect(properties(page).getByTestId('form-column-kind')).toContainText('Calculated')
    await expect(properties(page).getByTestId('form-column-key')).toContainText('total')
    await expect(propControl(page, 'columns.3.required')).toHaveCount(0)
    await expect(propControl(page, 'columns.3.hidden')).toBeVisible()
    await button(page, 'Edit column Total').click()
    await expect(settings).toHaveCount(0)

    await button(page, 'Edit column Qty').click()
    await propControl(page, 'columns.1.label').fill('Quantity')
    await expect(properties(page).getByTestId('form-column-key')).toContainText('qty')
    await propControl(page, 'columns.1.required').click()
    await expect(properties(page).getByTestId('form-column-qty-edit')).toContainText('Quantity *')
    await propControl(page, 'columns.1.min').fill('1')
    await propControl(page, 'columns.1.max').fill('9.5')
    await propControl(page, 'columns.1.min').fill('')

    // The open column moves and stays open, and its error moves with it
    await propControl(page, 'columns.1.label').fill('')
    await page.getByTestId('form-save').click()
    await expect(page.getByTestId('form-errors')).toBeVisible()
    await properties(page).getByTestId('form-column-qty-up').click()
    await expect.poll(() => columnOrder(page)).toEqual(['qty', 'item', 'price', 'total', 'id_2'])
    await expect(properties(page).getByTestId('form-column-key')).toContainText('qty')
    await expect(propControl(page, 'columns.0.label')).toHaveClass(/border-danger/)
    await expect(propControl(page, 'columns.1.label')).toHaveCount(0)
    await propControl(page, 'columns.0.label').fill('Qty')

    await button(page, 'Edit column Item').click()
    await propControl(page, 'columns.1.maxLength').fill('40')

    // Columns with one label have their place in the name of each button
    await addColumn(page, 'number', 'Price')
    await expect(button(page, 'Edit column 3 (Price)')).toBeVisible()
    await expect(button(page, 'Edit column 6 (Price)')).toBeVisible()
    await expect(button(page, 'Move column 3 (Price) up')).toBeVisible()
    await expect(button(page, 'Remove column 6 (Price)')).toBeVisible()

    // A choice list column has its options
    await addColumn(page, 'select', 'Size')
    await expect(propControl(page, 'options.0.label')).toHaveValue('Option 1')
    await properties(page).getByTestId('form-option-add').click()
    await expect(propControl(page, 'options.1.label')).toHaveValue('Option 2')

    // Remove asks. The last column stays
    await properties(page).getByTestId('form-column-item-remove').click()
    await button(page, 'Cancel').click()
    await expect(properties(page).getByTestId('form-column-item')).toBeVisible()
    for (const key of ['item', 'price', 'price_2', 'total', 'id_2', 'size']) {
        await properties(page).getByTestId(`form-column-${key}-remove`).click()
        await button(page, 'Remove').click()
        await expect(properties(page).getByTestId(`form-column-${key}`)).toHaveCount(0)
    }
    await expect(properties(page).getByTestId('form-column-qty-remove')).toBeDisabled()

    await saveForm(page)
    await page.reload()
    await select(page, 'parts', 'Parts')
    await button(page, 'Edit column Qty').click()
    await expect(propControl(page, 'columns.0.max')).toHaveValue('9.5')
    await expect(propControl(page, 'columns.0.min')).toHaveValue('')
})

test('builds a formula from its parts', async ({ page }) => {
    const firstPage = await newForm(page, 'Formula')
    await addField(page, firstPage, 'number', 'Qty')
    await addField(page, firstPage, 'toggle', 'Rush')
    await addField(page, firstPage, 'text', 'Note')
    await expect(page.getByTestId('form-formula')).toHaveCount(0)
    await addField(page, firstPage, 'table', 'Parts')
    await addColumn(page, 'number', 'Price')

    // The formula of a column reads the other columns of its row, and no table
    await addColumn(page, 'computed', 'Line')
    await page.getByTestId('form-column-formula-root-part').click()
    await expect(page.getByTestId('form-column-formula-root-part-field')).toContainText('Column')
    await expect(page.getByTestId('form-column-formula-root-part-sumOf')).toHaveCount(0)
    await expect(page.getByTestId('form-column-formula-root-part-count')).toHaveCount(0)
    await page.getByTestId('form-column-formula-root-part-field').click()
    await page.getByTestId('form-column-formula-root-field').click()
    await expect(page.getByTestId('form-column-formula-root-field-price')).toBeVisible()
    await expect(page.getByTestId('form-column-formula-root-field-item')).toHaveCount(0)
    await expect(page.getByTestId('form-column-formula-root-field-line')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await addField(page, firstPage, 'computed', 'Tax')
    await addField(page, firstPage, 'computed', 'Grand total')
    const formula = 'form-formula'
    const summary = page.getByTestId(`${formula}-summary`)
    const number = (id: string) => page.getByTestId(`${formula}-${id}-number`)
    await expect(summary).toHaveText('= 0')

    // Only number, toggle and calculated fields, not the field itself
    await pick(page, `${formula}-root-part`, 'field')
    await page.getByTestId(`${formula}-root-field`).click()
    await expect(page.getByTestId(`${formula}-root-field-rush`)).toBeVisible()
    await expect(page.getByTestId(`${formula}-root-field-tax`)).toBeVisible()
    await expect(page.getByTestId(`${formula}-root-field-note`)).toHaveCount(0)
    await expect(page.getByTestId(`${formula}-root-field-grand_total`)).toHaveCount(0)
    await page.keyboard.press('Escape')

    await pick(page, `${formula}-root-part`, 'round')
    await pick(page, `${formula}-root-places`, '0')
    await expect(summary).toHaveText('= round(Qty, 0)')

    await pick(page, `${formula}-root-part`, 'add')
    await pick(page, `${formula}-0-part`, 'number')
    await number('0').fill('5')
    await pick(page, `${formula}-1-part`, 'number')
    await number('1').fill('7')
    // The chip of a part says which part it picks
    await expect(page.getByLabel('Formula part: Add', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Part 2: Number', { exact: true })).toBeVisible()
    await expect(page.getByTestId(`${formula}-0-remove`)).toHaveCount(0)
    await page.getByTestId(`${formula}-root-add`).click()
    for (const name of ['Add part to Add', 'Remove part 3 of Add'])
        await expect(button(page, name)).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Number, part 2', exact: true })).toBeVisible()
    await page.getByTestId(`${formula}-0-remove`).click()
    await expect(number('0')).toHaveValue('7')
    await expect(page.getByTestId(`${formula}-0-remove`)).toHaveCount(0)

    // A cleared number is 0. A half-typed one is no number
    await pick(page, `${formula}-root-part`, 'number')
    await number('root').fill('')
    await expect(summary).toHaveText('= 0')
    await number('root').fill('-')
    await expect(summary).toHaveText('= ?')
    await expect(number('root')).toHaveValue('-')

    await pick(page, `${formula}-root-part`, 'count')
    await expect(summary).toHaveText('= rows in Parts')

    // A cycle shows at once
    // The first key of the cycle in the order of the keys shows it: `grand_total`
    await select(page, 'tax', 'Tax')
    await pick(page, `${formula}-root-part`, 'field')
    await pick(page, `${formula}-root-field`, 'grand_total')
    await select(page, 'grand_total', 'Grand total')
    await pick(page, `${formula}-root-part`, 'field')
    await pick(page, `${formula}-root-field`, 'tax')
    await expect(page.getByTestId(`${formula}-error`)).toContainText('formula cycle')
    await pick(page, `${formula}-root-part`, 'number')

    // A text that is no number stays, and the save refuses it
    await number('root').fill('12,5')
    await page.getByTestId('form-save').click()
    await expect(page.getByTestId(`${formula}-error`)).toHaveText('Enter a number')
    const focused = page.getByTestId('form-properties').locator(':focus')
    await expect(focused).toHaveAttribute('data-testid', new RegExp(`^${formula}-root`))
    await expect(number('root')).toHaveValue('12,5')
    await number('root').fill('2.5')
    await propControl(page, 'decimals').fill('')
    await saveForm(page)

    await page.reload()
    await select(page, 'grand_total', 'Grand total')
    await expect(number('root')).toHaveValue('2.5')
    await expect(summary).toHaveText('= 2.5')
    await select(page, 'tax', 'Tax')
    await expect(propControl(page, 'decimals')).toHaveValue('0')
})

test('offers in a rule only what a form can hold', async ({ page }) => {
    const firstPage = await newForm(page, 'Rules')
    await addField(page, firstPage, 'select', 'Severity')
    await addField(page, firstPage, 'select', 'Priority')
    await addField(page, firstPage, 'text', 'Steps')
    await addField(page, firstPage, 'date', 'Due')
    await addField(page, firstPage, 'number', 'Amount')
    await addField(page, firstPage, 'select', 'Tags')
    await propControl(page, 'multiple').click()
    await properties(page).getByTestId('form-option-add').click()

    await page.getByTestId('form-tab-rules').click()
    await expect(page.getByText('No rules yet', { exact: false })).toBeVisible()
    const add = page.getByTestId('form-rule-add')
    await add.click()
    await expect(page.getByTestId('form-rule-0')).toBeVisible()
    await expect(page.getByTestId('form-cond-0-0')).toHaveCount(0)
    await expect(page.getByTestId('form-action-0-0')).toHaveCount(0)

    // A rule with nothing says so in its card
    await expect(page.getByTestId('form-rule-error-0')).toHaveCount(0)
    await page.getByTestId('form-save').click()
    await expect(page.getByTestId('form-rule-error-0')).toContainText('Add at least one condition')

    await page.getByTestId('form-cond-add-0').click()
    // The same field again keeps the operator and the value. A different one starts again
    await pick(page, 'form-cond-field-0-0', 'severity')
    await pick(page, 'form-cond-op-0-0', 'is_not')
    await page.getByTestId('form-cond-value-0-0-option_1').click()
    await pick(page, 'form-cond-field-0-0', 'severity')
    await expect(page.getByTestId('form-cond-op-0-0')).toContainText('is not')
    await pick(page, 'form-cond-field-0-0', 'steps')
    await expect(page.getByTestId('form-cond-op-0-0')).not.toContainText('is not')
    await expect(page.getByRole('textbox', { name: 'Condition value' })).toHaveValue('')

    // A date that a condition compares with
    await pick(page, 'form-cond-field-0-0', 'due')
    await pick(page, 'form-cond-op-0-0', 'before')
    const compared = page.getByRole('textbox', { name: 'Condition value' })
    await compared.fill('soon')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveText('Use YYYY-MM-DD')
    await compared.fill('2026-01-31')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveCount(0)

    // Another operator empties the value, so its error goes away too
    await compared.fill('soon')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveText('Use YYYY-MM-DD')
    await pick(page, 'form-cond-op-0-0', 'after')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveCount(0)

    // A number that it compares with. In the region of the browser, "12,5" is no clear number, and the field shows it
    await pick(page, 'form-cond-field-0-0', 'amount')
    await pick(page, 'form-cond-op-0-0', 'gt')
    for (const text of ['12,5', 'abc']) {
        await compared.fill(text)
        await expect(page.getByTestId('form-cond-error-0-0')).toHaveText('Enter a number')
        await expect(compared).toHaveValue(text)
    }
    await compared.fill('12.5')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveCount(0)
    await compared.fill('abc')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveText('Enter a number')
    await pick(page, 'form-cond-op-0-0', 'is_empty')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveCount(0)
    await pick(page, 'form-cond-op-0-0', 'gt')
    await compared.fill('abc')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveText('Enter a number')
    await pick(page, 'form-cond-field-0-0', 'steps')
    await expect(page.getByTestId('form-cond-error-0-0')).toHaveCount(0)

    // Set options is only for a choice list, and starts from its options
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'steps')
    await page.getByTestId('form-action-kind-0-0').click()
    await expect(page.getByTestId('form-action-kind-0-0-require')).toBeVisible()
    await expect(page.getByTestId('form-action-kind-0-0-set_options')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await pick(page, 'form-action-target-0-0', 'severity')
    await pick(page, 'form-action-kind-0-0', 'set_options')
    const secondOption = page.getByTestId('form-action-option-remove-0-0-1')
    await expect(secondOption).toHaveCount(0)
    await page.getByTestId('form-action-option-add-0-0').click()
    await expect(secondOption).toBeVisible()
    await pick(page, 'form-action-target-0-0', 'severity')
    await expect(secondOption).toBeVisible()
    await pick(page, 'form-action-target-0-0', 'priority')
    await expect(secondOption).toHaveCount(0)

    await pick(page, 'form-action-kind-0-0', 'set_value')
    await page.getByTestId('form-action-value-0-0-option_1').click()

    // A list for a multiple select
    await pick(page, 'form-action-target-0-0', 'tags')
    await pick(page, 'form-action-kind-0-0', 'set_value')
    await page.getByTestId('form-action-value-0-0-option_1').click()
    await page.getByTestId('form-action-value-0-0-option_2').click()

    // A date that an action writes
    await pick(page, 'form-action-target-0-0', 'due')
    await pick(page, 'form-action-kind-0-0', 'set_value')
    const written = page.getByTestId('form-action-value-0-0-date')
    await written.fill('later')
    await expect(page.getByTestId('form-action-error-0-0')).toHaveCount(0)
    await written.blur()
    await expect(page.getByTestId('form-action-error-0-0')).toHaveText('Use YYYY-MM-DD')

    // A page cannot be required
    await pick(page, 'form-action-kind-0-0', 'require')
    await pick(page, 'form-action-target-0-0', `page:${firstPage}`)
    await expect(page.getByTestId('form-action-kind-0-0')).toContainText('Show')
})

test('keeps the other rules and the selection when a rule goes', async ({ page }) => {
    const firstPage = await newForm(page, 'Rule list')
    await addField(page, firstPage, 'select', 'Severity')
    await page.getByTestId('form-tab-rules').click()
    const add = page.getByTestId('form-rule-add')
    const affected = page.getByTestId('form-rule-affected')
    await add.click()
    await add.click()
    await add.click()
    await page.getByTestId('form-cond-add-1').click()
    await pick(page, 'form-cond-field-1-0', 'severity')
    await expect(affected.getByTestId('form-field-severity')).toContainText('when')

    await page.getByTestId('form-rule-remove-0').click()
    await expect(page.getByTestId('form-rule-2')).toHaveCount(0)
    await expect(page.getByTestId('form-cond-field-0-0')).toContainText('Severity')
    await expect(page.getByTestId('form-cond-field-1-0')).toHaveCount(0)

    // With no rule selected, one press still removes: the rules do not move under the pointer. No rule is selected after
    await expect(affected).toHaveCount(0)
    await page.getByTestId('form-rule-remove-1').click()
    await expect(page.getByTestId('form-rule-1')).toHaveCount(0)
    await expect(affected).toHaveCount(0)

    // A phone has no picture of the affected fields
    await page.setViewportSize(PHONE)
    await expect(page.getByTestId('form-rule-0')).toBeVisible()
    await expect(affected).toHaveCount(0)
})

test('previews the draft with its defaults', async ({ page }) => {
    const firstPage = await newForm(page, 'Preview')
    await addField(page, firstPage, 'text', 'Name')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'toggle', 'Flag')
    await pickDefault(page, 'on')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'textarea', 'Details')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'select', 'Kind')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'select', 'Tags')
    await propControl(page, 'multiple').click()
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'checklist', 'Tasks')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'table', 'Parts')
    await propControl(page, 'required').click()

    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    const flag = dialog.getByRole('switch', { name: 'Flag' })
    await expect(flag).toBeChecked()
    await flag.click()
    // One page: Done checks the values, and each input tells its own error to a screen reader
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    const wrong = [
        { input: dialog.getByTestId('form-input-name'), text: 'Name is required' },
        { input: flag, text: 'Flag is required' },
        { input: dialog.getByTestId('form-input-details'), text: 'Details is required' },
        { input: dialog.getByLabel('Kind: Choose…'), text: 'Kind is required' },
        { input: dialog.getByRole('group', { name: 'Tags' }), text: 'Tags is required' },
        { input: dialog.getByRole('group', { name: 'Tasks' }), text: 'Tasks is required' },
        { input: dialog.getByRole('group', { name: 'Parts' }), text: 'Parts is required' },
    ]
    for (const { input, text } of wrong) {
        await expect(input).toHaveAttribute('aria-invalid', 'true')
        await expect(input).toHaveAccessibleDescription(text)
    }
    await expect(dialog.getByRole('alert')).toHaveCount(wrong.length)

    // A window that becomes narrow drops the phone frame
    await dialog.getByTestId('form-preview-phone').click()
    await expect(dialog.getByTestId('form-preview-viewport-phone')).toBeVisible()
    await page.setViewportSize(PHONE)
    await expect(dialog.getByTestId('form-preview-viewport-phone')).toHaveCount(0)
})

test('the preview hides and shows what the public page hides and shows', async ({ page }) => {
    const firstPage = await newForm(page, 'Chain')
    for (const label of ['Name', 'Extra', 'Comment']) await addField(page, firstPage, 'text', label)

    // The name "secret" hides Extra, and the text "x" in Extra hides Comment
    await page.getByTestId('form-tab-rules').click()
    const rules = [
        { when: 'name', is: 'secret', hides: 'extra' },
        { when: 'extra', is: 'x', hides: 'comment' },
    ]
    for (const [i, rule] of rules.entries()) {
        await page.getByTestId('form-rule-add').click()
        await page.getByTestId(`form-cond-add-${i}`).click()
        await pick(page, `form-cond-field-${i}-0`, rule.when)
        await page.getByRole('textbox', { name: 'Condition value' }).last().fill(rule.is)
        await page.getByTestId(`form-action-add-${i}`).click()
        await pick(page, `form-action-target-${i}-0`, rule.hides)
        await pick(page, `form-action-kind-${i}-0`, 'hide')
    }

    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    const field = (key: string) => dialog.getByTestId(`form-field-${key}`)
    await dialog.getByTestId('form-input-extra').fill('x')
    await expect(field('comment')).toHaveCount(0)
    // A web form does not send what a rule hides, so the text of Extra hides nothing now
    await dialog.getByTestId('form-input-name').fill('secret')
    await expect(field('extra')).toHaveCount(0)
    await expect(field('comment')).toBeVisible()
    await dialog.getByTestId('form-input-name').fill('open')
    await expect(dialog.getByTestId('form-input-extra')).toHaveValue('x')
    await expect(field('comment')).toHaveCount(0)
})

test('no sheet opens above the question of a dirty form when a phone turns', async ({ page }) => {
    const firstPage = await newForm(page, 'Turned question')
    await addField(page, firstPage, 'text', 'Name')
    const sheet = page.getByTestId('form-panel-sheet')
    await page.setViewportSize({ width: PHONE.height, height: PHONE.width })
    await expect(page.getByTestId('form-panel')).toBeVisible()
    await page.goBack()
    const question = page.getByRole('dialog', { name: 'Discard changes?' })
    await expect(question).toBeVisible()

    await page.setViewportSize(PHONE)
    // The column is gone, so the turn is done
    await expect(page.getByTestId('form-panel')).toHaveCount(0)
    await expect(sheet).toHaveCount(0)
    await question.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(question).toHaveCount(0)
    await expect(sheet).toBeVisible()
})

// Chromium takes the insets of a phone from the debugger. This shows the place of the parts, and not that the system
// bars of a device leave them their presses: only a device shows that.
test('the preview keeps clear of the notch and the system bars when a phone turns', async ({
    page,
}) => {
    const firstPage = await newForm(page, 'Insets')
    await addField(page, firstPage, 'text', 'Name')
    const debug = await page.context().newCDPSession(page)
    const turn = async (size: { width: number; height: number }, insets: Insets) => {
        await debug.send('Emulation.setSafeAreaInsetsOverride', { insets })
        await page.setViewportSize(size)
    }
    const onItsSide = { width: PHONE.height, height: PHONE.width }
    const landscape = { top: 0, right: 59, bottom: 21, left: 59 }
    const portrait = { top: 59, right: 0, bottom: 34, left: 0 }

    const dialog = page.getByTestId('form-preview-dialog')
    const title = dialog.getByText('Preview', { exact: true })
    const close = dialog.getByRole('button', { name: 'Close', exact: true })
    const done = dialog.getByRole('button', { name: 'Done', exact: true })

    await turn(onItsSide, landscape)
    await page.getByTestId('form-preview').click()
    for (const part of [title, close, done]) await expectClearOf(part, onItsSide, landscape)

    await turn(PHONE, portrait)
    for (const part of [title, close, done]) await expectClearOf(part, PHONE, portrait)
    // The surface itself goes to each edge of the glass
    await expect
        .poll(() => dialog.boundingBox())
        .toEqual({ x: 0, y: 0, width: PHONE.width, height: PHONE.height })

    await turn(onItsSide, landscape)
    for (const part of [title, close, done]) await expectClearOf(part, onItsSide, landscape)
    await turn(PHONE, portrait)
    // The selected field has a column in landscape and a sheet in portrait, which must not cover the preview
    await close.click()
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('form-panel-sheet')).toBeVisible()
})

test('keeps a hidden field, a title typed without Enter and a list of defaults', async ({
    page,
}) => {
    const firstPage = await newForm(page, 'Kept')
    await addField(page, firstPage, 'text', 'Secret')
    await propControl(page, 'hidden').click()
    await addField(page, firstPage, 'select', 'Tags')
    await propControl(page, 'multiple').click()
    await properties(page).getByTestId('form-option-add').click()
    await pickDefault(page, 'literal')
    const option = (value: string) => page.getByTestId(`form-default-option-${value}`)
    await option('option_1').click()
    await option('option_2').click()
    const title = page.getByTestId(`form-page-title-${firstPage}`)
    await title.fill('Details')
    await title.blur()
    await saveForm(page)

    await page.reload()
    await expect(title).toHaveValue('Details')
    await select(page, 'tags', 'Tags')
    await expect(option('option_1')).toBeChecked()
    await expect(option('option_2')).toBeChecked()
    await select(page, 'secret', 'Secret')
    await expect(propControl(page, 'hidden')).toBeChecked()

    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    await expect(dialog.getByTestId('form-field-tags')).toBeVisible()
    await expect(dialog.getByTestId('form-field-secret')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // A condition on a text field takes a typed value, which has a name
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'secret')
    await expect(page.getByRole('textbox', { name: 'Condition value', exact: true })).toBeVisible()
})

test('a field that moves down gives its placeholder to no other field', async ({ page }) => {
    const firstPage = await newForm(page, 'Neighbours')
    await addField(page, firstPage, 'text', 'Nick')
    await addField(page, firstPage, 'text', 'Other')
    await select(page, 'nick', 'Nick')
    await propControl(page, 'placeholder').fill('Old hint')
    await saveForm(page)
    // The form must start with the stored hint
    await page.reload()

    await select(page, 'nick', 'Nick')
    await expect(propControl(page, 'placeholder')).toHaveValue('Old hint')
    await properties(page).getByTestId('form-prop-move-down').click()
    await expect.poll(() => fieldOrder(page, firstPage)).toEqual(['other', 'nick'])
    await select(page, 'other', 'Other')
    await expect(propControl(page, 'placeholder')).toHaveValue('')
    await saveForm(page)

    await page.reload()
    await select(page, 'other', 'Other')
    await expect(propControl(page, 'placeholder')).toHaveValue('')
    await select(page, 'nick', 'Nick')
    await expect(propControl(page, 'placeholder')).toHaveValue('Old hint')
})

test('edits and deletes a field in the sheet of a phone', async ({ page }) => {
    const firstPage = await newForm(page, 'Sheet')
    await addField(page, firstPage, 'text', 'Kept')
    await addField(page, firstPage, 'text', 'Gone')
    await saveForm(page)
    await page.setViewportSize(PHONE)
    const sheet = page.getByTestId('form-panel-sheet')
    const closeSheet = async () => {
        await page.keyboard.press('Escape')
        await expect(sheet).toBeHidden()
    }

    // The last field is still selected, so its sheet opens with the phone layout
    await expect(sheet).toBeVisible()
    await closeSheet()
    await select(page, 'kept', 'Kept')
    await expect(sheet).toBeVisible()
    await propControl(page, 'label').first().fill('Renamed')
    await closeSheet()
    await select(page, 'gone', 'Gone')
    await properties(page).getByTestId('form-prop-delete').click()
    await button(page, 'Delete').click()
    await expect(canvas(page).getByTestId('form-field-gone')).toHaveCount(0)
    await expect(sheet).toBeHidden()
    await saveForm(page)

    await page.reload()
    await expect(canvas(page).getByTestId('form-field-kept')).toContainText('Renamed')
    await expect(canvas(page).getByTestId('form-field-gone')).toHaveCount(0)
})

test('offers a size limit for a file of a web form', async ({ page }) => {
    const firstPage = await newForm(page, 'Files')
    await addField(page, firstPage, 'file', 'Photo')
    await expect(properties(page).getByText('Accepted types', { exact: true })).toBeVisible()
    await expect(propControl(page, 'maxSizeMb')).toBeVisible()
})

test.describe('with a finger', () => {
    test.use({ hasTouch: true, isMobile: true })

    test('gives each small control of the builder a target of 44 pt', async ({ page }) => {
        const firstPage = await newForm(page, 'Finger')
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
        const tooSmall: string[] = []
        const measure = async (name: string, control: Locator) => {
            await control.scrollIntoViewIfNeeded()
            const box = await control.boundingBox()
            if (!box) throw new Error(`${name} is not laid out`)
            const { width, height } = box
            if (width < 44 || height < 44) tooSmall.push(`${name}: ${width} x ${height}`)
        }

        await measure('page delete', page.getByTestId(`form-page-delete-${firstPage}`))
        await addField(page, firstPage, 'select', 'Severity')
        await measure('panel close', page.getByTestId('form-panel-close'))
        await measure('default', page.getByTestId('form-default-mode'))
        await measure('option remove', button(page, 'Remove option Option 1'))
        await measure('option down', button(page, 'Move option Option 1 down').first())

        await addField(page, firstPage, 'table', 'Parts')
        await measure('column', properties(page).getByTestId('form-column-item-edit'))
        await measure('column up', properties(page).getByTestId('form-column-item-up'))
        await measure('column remove', properties(page).getByTestId('form-column-item-remove'))

        await page.getByTestId('form-tab-rules').click()
        await page.getByTestId('form-rule-add').click()
        await measure('rule remove', page.getByTestId('form-rule-remove-0'))
        await page.getByTestId('form-cond-add-0').click()
        await pick(page, 'form-cond-field-0-0', 'severity')
        await measure('choice chip', page.getByTestId('form-cond-value-0-0-option_1'))
        expect(tooSmall).toEqual([])
    })
})
