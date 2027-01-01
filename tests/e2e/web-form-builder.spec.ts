// The builder of forms (Settings → Forms) with the host of core, "Web form". The host has no built-in field, so each
// test adds the fields that it needs.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    clearSession,
    login,
    loginAs,
    openSettings,
    PHONE,
    settingsLink,
    signInAsCollaborator,
    signOut,
} from './helpers'
import {
    addColumn,
    addField,
    answerPrompt,
    canvas,
    columnOrder,
    createForm,
    fieldOrder,
    formIdOf,
    formRow,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
    select,
    setWidth,
    watchErrors,
} from './web-forms-helpers'

let errors: string[]

test.beforeEach(({ page }) => {
    errors = watchErrors(page)
})

test.afterEach(() => expect(errors).toEqual([]))

/** A form name that no other test of this worker uses: they share one database. */
function uniqueName(prefix: string): string {
    return `${prefix} ${test.info().workerIndex}-${Date.now()}`
}

type Box = { x: number; y: number; width: number; height: number }

async function boxOf(locator: Locator): Promise<Box> {
    const box = await locator.boundingBox()
    if (!box) throw new Error('element is not laid out')
    return box
}

/** Both side edges of `inner` lie within `outer`: nothing is cut off by the column of the canvas. */
function expectInsideSides(inner: Box, outer: Box) {
    expect(inner.x).toBeGreaterThanOrEqual(outer.x)
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
}

/** A real pointer drag: press on the handle, move in steps, release once the expected drop bar shows. */
async function drag(page: Page, handle: Locator, to: [number, number], dropBar: Locator) {
    const from = await boxOf(handle)
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 12 })
    await expect(dropBar).toBeVisible()
    await page.mouse.up()
}

async function widthShare(cell: Locator, container: Locator): Promise<number> {
    const [a, b] = await Promise.all([cell.boundingBox(), container.boundingBox()])
    return a && b ? a.width / b.width : 1
}

const TRANSPARENT = 'rgba(0, 0, 0, 0)'
const styleOf = (locator: Locator, property: 'borderLeftColor' | 'backgroundColor' | 'opacity') =>
    locator.evaluate((el, name) => getComputedStyle(el)[name], property)

async function addBasicFields(page: Page, pageKey: string) {
    await addField(page, pageKey, 'text', 'Name')
    await addField(page, pageKey, 'textarea', 'Notes')
    await addField(page, pageKey, 'date', 'Due')
}

async function formNames(page: Page): Promise<string[]> {
    const rows = page.locator('[data-testid^="forms-open-"]')
    // A row also shows its badges, so take the first text of each
    return rows.evaluateAll(els => els.map(el => el.firstElementChild?.textContent ?? ''))
}

test('builds a form with fields, pages, a drag and a rule, saves it and previews it', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page)
    await expect(formRow(page, 'Web form')).toBeVisible()

    await createForm(page, uniqueName('Bug'))
    const [firstPage] = await pageKeys(page)
    await addBasicFields(page, firstPage)

    // A choice list: the new cell is selected and the panel shows its options
    await addField(page, firstPage, 'select', 'Severity')
    const severity = canvas(page).getByTestId('form-field-severity')
    await expect(severity).toBeVisible()
    await expect(properties(page).getByTestId('form-prop-key')).toContainText('severity')
    await expect(properties(page).getByText('Options', { exact: true })).toBeVisible()
    await properties(page).getByTestId('form-option-add').click()
    await propControl(page, 'options.1.label').fill('High')
    await propControl(page, 'options.1.value').fill('high')
    await propControl(page, 'width-third').click()
    await expect.poll(() => widthShare(severity, canvas(page))).toBeLessThan(0.4)

    // A second page, renamed, with a text field on it
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, secondPage] = await pageKeys(page)
    const title = page.getByTestId(`form-page-title-${secondPage}`)
    await title.fill('Repro')
    await title.press('Enter')
    await expect(title).toHaveValue('Repro')
    await addField(page, secondPage, 'text', 'Steps')
    await expect.poll(() => fieldOrder(page, secondPage)).toEqual(['steps'])

    // Drag Steps to the first page, before Severity
    const before = ['name', 'notes', 'due', 'severity']
    expect(await fieldOrder(page, firstPage)).toEqual(before)
    const corner = await boxOf(severity)
    await drag(
        page,
        page.getByTestId('form-handle-steps'),
        [corner.x + 12, corner.y + 8],
        canvas(page).getByTestId('form-field-severity-drop-before')
    )
    await expect
        .poll(() => fieldOrder(page, firstPage))
        .toEqual(['name', 'notes', 'due', 'steps', 'severity'])
    expect(await fieldOrder(page, secondPage)).toEqual([])

    // Let go over the title of the page, above each cell: it lands first, not last
    const header = await boxOf(page.getByTestId(`form-page-header-${firstPage}`))
    await drag(
        page,
        page.getByTestId('form-handle-steps'),
        [header.x + header.width / 2, header.y + header.height / 2],
        canvas(page).getByTestId('form-field-name-drop-before')
    )
    await expect.poll(() => fieldOrder(page, firstPage)).toEqual(['steps', ...before])

    // Back to its page with the page picker of the panel, which needs no drag
    await select(page, 'steps', 'Steps')
    await pick(page, 'form-prop-page', secondPage)
    await expect.poll(() => fieldOrder(page, secondPage)).toEqual(['steps'])
    expect(await fieldOrder(page, firstPage)).toEqual(before)

    // Two half cells share a row, for the Phone check of the preview below
    await setWidth(page, 'name', 'Name', 'half')
    await setWidth(page, 'notes', 'Notes', 'half')

    // Rules: when severity is high, require steps
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'severity')
    await page.getByTestId('form-cond-value-0-0-high').click()
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'steps')
    await pick(page, 'form-action-kind-0-0', 'require')
    const affected = page.getByTestId('form-rule-affected')
    await expect(affected.getByTestId('form-field-severity')).toContainText('when')
    await expect(affected.getByTestId('form-field-steps')).toContainText('Require')

    // Save, then load the page again: what was saved comes back
    await saveForm(page)
    await page.reload()
    await expect(canvas(page).getByTestId('form-field-severity')).toBeVisible()
    expect(await fieldOrder(page, secondPage)).toEqual(['steps'])
    await expect(page.getByTestId(`form-page-title-${secondPage}`)).toHaveValue('Repro')
    await page.getByTestId('form-tab-rules').click()
    await expect(page.getByTestId('form-cond-field-0-0')).toContainText('Severity')
    await expect(page.getByTestId('form-action-kind-0-0')).toContainText('Require')
    await expect(page.getByTestId('form-action-target-0-0')).toContainText('Steps')

    // The rule is in the card list after the load
    await expect(page.getByTestId('form-rule-0')).toBeVisible()

    // Preview: a two-step wizard where High makes Steps required
    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    await expect(dialog.getByTestId('form-wizard-steps')).toContainText('Repro')

    // Desktop keeps the two half cells on one row; Phone stacks them in a frame of 390 px
    const cellA = dialog.getByTestId('form-field-name')
    const cellB = dialog.getByTestId('form-field-notes')
    await expect.poll(async () => (await boxOf(cellB)).y).toBeCloseTo((await boxOf(cellA)).y, 0)
    await dialog.getByTestId('form-preview-phone').click()
    const frame = dialog.getByTestId('form-preview-viewport-phone')
    expect((await boxOf(frame)).width).toBe(390)
    await expect.poll(async () => (await boxOf(cellB)).y > (await boxOf(cellA)).y).toBe(true)
    await dialog.getByTestId('form-preview-desktop').click()
    await expect(frame).toHaveCount(0)
    await dialog.getByTestId('form-input-name').fill('Crash on save')
    await dialog.getByTestId('form-input-severity').getByLabel('Severity: Choose…').click()
    await page.getByRole('menuitem', { name: 'High', exact: true }).click()
    await dialog.getByTestId('form-wizard-next').click()
    const steps = dialog.getByTestId('form-field-steps')
    await expect(steps.getByText('*', { exact: true })).toBeVisible()
    await dialog.getByTestId('form-wizard-next').click()
    await expect(steps.getByRole('alert')).toBeVisible()
    await expect(dialog).toBeVisible()
})

test('builds a table with a calculated column and a calculated total, saves, reloads and previews it', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Quote'))
    const [firstPage] = await pageKeys(page)
    await addField(page, firstPage, 'text', 'Name')

    // A table starts with an Item column; add Qty, Price and a calculated Total
    await addField(page, firstPage, 'table', 'Parts')
    await expect(properties(page).getByTestId('form-column-item')).toBeVisible()
    await addColumn(page, 'number', 'Qty')
    await addColumn(page, 'number', 'Price')
    await addColumn(page, 'computed', 'Total')

    // Total = Qty × Price, picked from menus
    const column = 'form-column-formula'
    await pick(page, `${column}-root-part`, 'mul')
    await pick(page, `${column}-0-part`, 'field')
    await pick(page, `${column}-1-part`, 'field')
    await pick(page, `${column}-1-field`, 'price')
    await expect(page.getByTestId(`${column}-summary`)).toHaveText('= Qty × Price')
    await propControl(page, 'columns.3.decimals').fill('2')
    await expect(canvas(page).getByTestId('form-table-parts-head-total')).toBeVisible()

    // Reorder with the keyboard: Price goes above Qty
    await page.getByTestId('form-column-price-up').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => columnOrder(page)).toEqual(['item', 'price', 'qty', 'total'])

    // A calculated value that adds up the Total column. The canvas says that it is calculated
    await addField(page, firstPage, 'computed', 'Grand total')
    await pick(page, 'form-formula-root-part', 'sumOf')
    await pick(page, 'form-formula-root-column', 'total')
    await expect(page.getByTestId('form-formula-summary')).toHaveText('= sum of Total in Parts')
    await propControl(page, 'decimals').fill('2')
    await expect(canvas(page).getByTestId('form-field-grand_total')).toContainText('Calculated')

    // Save: the server checks the definition again. Then load the page again
    await saveForm(page)
    await page.reload()
    await select(page, 'grand_total', 'Grand total')
    await expect(page.getByTestId('form-formula-summary')).toHaveText('= sum of Total in Parts')
    await select(page, 'parts', 'Parts')
    await expect.poll(() => columnOrder(page)).toEqual(['item', 'price', 'qty', 'total'])

    // Preview: the Total of a row and the Grand total follow what is typed
    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    await dialog.getByTestId('form-input-name').fill('Bracket')
    await dialog.getByTestId('form-table-parts-add').click()
    const rowTestId = await dialog
        .locator('[data-testid^="form-table-parts-row-"]')
        .first()
        .getAttribute('data-testid')
    const row = (rowTestId ?? '').replace('form-table-parts-row-', '')
    // A new row focuses its first cell on the next frame; typing before that lands there
    await expect(dialog.getByTestId(`form-table-parts-${row}-item`)).toBeFocused()
    await dialog.getByTestId(`form-table-parts-${row}-qty`).fill('3')
    await dialog.getByTestId(`form-table-parts-${row}-price`).fill('2.5')
    await expect(dialog.getByTestId(`form-table-parts-${row}-total`)).toHaveText('7.50')
    await expect(dialog.getByTestId('form-input-grand_total')).toHaveText('7.50')
})

test('names a formula that reads a removed column and does not save', async ({ page }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Broken quote'))
    const [firstPage] = await pageKeys(page)
    await addField(page, firstPage, 'table', 'Parts')
    await addColumn(page, 'number', 'Qty')
    await addColumn(page, 'computed', 'Total')
    await pick(page, 'form-column-formula-root-part', 'field')
    await expect(page.getByTestId('form-column-formula-summary')).toHaveText('= Qty')

    await properties(page).getByTestId('form-column-qty-remove').click()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByTestId('form-column-formula-summary')).toHaveText('= qty (missing)')
    const save = page.getByTestId('form-save')
    await save.click()
    await expect(page.getByTestId('form-errors')).toContainText(
        "Field 'Parts', column 'Total', formula: unknown column qty"
    )
    await expect(save).toBeEnabled()
})

test('shows where a sideways drag lands and keeps the outline inside the canvas', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Layout'))
    const [firstPage] = await pageKeys(page)
    await addBasicFields(page, firstPage)
    const leftCell = canvas(page).getByTestId('form-field-name')
    const rightCell = canvas(page).getByTestId('form-field-notes')

    await setWidth(page, 'name', 'Name', 'half')
    await expect.poll(() => widthShare(leftCell, canvas(page))).toBeLessThan(0.6)
    await setWidth(page, 'notes', 'Notes', 'half')
    await expect.poll(() => widthShare(rightCell, canvas(page))).toBeLessThan(0.6)
    await expect
        .poll(async () => (await boxOf(rightCell)).y)
        .toBeCloseTo((await boxOf(leftCell)).y, 0)

    // The right cell is selected; its outline is whole, not cut by the canvas
    const rightBox = canvas(page).getByTestId('form-field-notes-box')
    await expect.poll(() => styleOf(rightBox, 'borderLeftColor')).not.toBe(TRANSPARENT)
    const canvasBox = await boxOf(canvas(page))
    expectInsideSides(await boxOf(rightBox), canvasBox)

    // A real drag of the right cell: over its own right half, then below the row, then over the left half of its
    // neighbor
    const handle = await boxOf(page.getByTestId('form-handle-notes'))
    const target = await boxOf(leftCell)
    const own = await boxOf(rightCell)
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(own.x + own.width * 0.75, own.y + own.height / 2, { steps: 8 })
    // A ghost chip with the label of the field follows the pointer
    const ghost = page.getByTestId('form-drag-ghost')
    await expect(ghost).toHaveText('Notes')
    expect((await boxOf(ghost)).x).toBeGreaterThan(own.x + own.width * 0.75)
    await expect(canvas(page).getByTestId('form-field-notes-drop-after')).toBeVisible()
    // Below the last row of the page its end bar sits above the footer, not under it
    const last = await boxOf(canvas(page).getByTestId('form-field-due'))
    await page.mouse.move(last.x + last.width / 2, last.y + last.height + 4, { steps: 4 })
    const endBar = canvas(page).getByTestId(`form-page-${firstPage}-drop-end`)
    await expect(endBar).toBeVisible()
    const footer = await boxOf(page.getByTestId(`form-add-field-${firstPage}`))
    expect((await boxOf(endBar)).y).toBeLessThan(footer.y)
    await page.mouse.move(target.x + target.width / 4, target.y + target.height / 2, { steps: 15 })
    await expect(endBar).toBeHidden()
    const bar = canvas(page).getByTestId('form-field-name-drop-before')
    await expect(bar).toBeVisible()
    const barBox = await boxOf(bar)
    expectInsideSides(barBox, canvasBox)
    expect(barBox.width).toBeGreaterThanOrEqual(2)
    expect(
        await styleOf(canvas(page).getByTestId('form-field-name-box'), 'backgroundColor')
    ).not.toBe(TRANSPARENT)
    expect(Number(await styleOf(rightCell, 'opacity'))).toBeLessThan(1)
    await page.mouse.up()
    await expect(ghost).toBeHidden()

    await expect.poll(() => fieldOrder(page, firstPage)).toEqual(['notes', 'name', 'due'])
    expect(Number(await styleOf(rightCell, 'opacity'))).toBe(1)
    await expect(bar).toBeHidden()
    const [movedBox, otherBox] = await Promise.all([boxOf(rightCell), boxOf(leftCell)])
    expect(movedBox.x).toBeLessThan(otherBox.x)
    expect(movedBox.y).toBeCloseTo(otherBox.y, 0)
})

test('renames and deletes forms; the default form cannot be deleted', async ({
    page,
    startSecondServer,
}) => {
    // A server of its own: the list is exactly what this test makes
    const server = await startSecondServer()
    const saves = watchSaves(page)
    await login(page, { startAt: server.url })
    await openFormsSettings(page)
    await expect(formRow(page, 'Web form')).toContainText('Default')

    const defaultId = await formIdOf(page, 'Web form')
    // A screen reader says that it opens a menu
    await expect(page.getByTestId(`forms-menu-${defaultId}`)).toHaveRole('button')
    await page.getByTestId(`forms-menu-${defaultId}`).click()
    const deleteDefault = page.getByTestId(`forms-delete-${defaultId}`)
    await expect(deleteDefault).toHaveAttribute('aria-disabled', 'true')
    await expect(deleteDefault).toContainText('default form')
    await page.keyboard.press('Escape')
    await expect(deleteDefault).toBeHidden()

    // The key of "New form" opens the dialog too
    await page.keyboard.press('n')
    await answerPrompt(page, 'New form', 'Task')
    await expect(page.getByTestId('form-editor')).toBeVisible()
    await page.getByTestId('form-back').click()
    await createForm(page, 'Scratch')
    await page.getByTestId('form-back').click()
    await expect.poll(() => formNames(page)).toEqual(['Web form', 'Task', 'Scratch'])

    const taskId = await formIdOf(page, 'Task')
    await page.getByTestId(`forms-menu-${taskId}`).click()
    await page.getByTestId(`forms-rename-${taskId}`).click()
    await answerPrompt(page, 'Rename form', 'Job application')

    const scratchId = await formIdOf(page, 'Scratch')
    await page.getByTestId(`forms-open-${scratchId}`).click()
    const [scratchPage] = await pageKeys(page)
    await addField(page, scratchPage, 'text', 'Copied note')
    await saveForm(page)
    await page.getByTestId('form-back').click()
    await page.getByTestId(`forms-menu-${scratchId}`).click()
    await page.getByTestId(`forms-duplicate-${scratchId}`).click()
    // The copy has the fields of its source
    await expect(canvas(page).getByTestId('form-field-copied_note')).toBeVisible()
    await page.getByTestId('form-back').click()
    await expect(formRow(page, 'Scratch copy')).toBeVisible()
    const copyId = await formIdOf(page, 'Scratch copy')

    for (const id of [copyId, scratchId]) {
        await page.getByTestId(`forms-menu-${id}`).click()
        await page.getByTestId(`forms-delete-${id}`).click()
        const warning =
            'Records using this form must change type first; the server refuses to delete a form in use.'
        await expect(page.getByText(warning, { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(page.getByTestId(`forms-row-${id}`)).toBeHidden()
    }
    await expect.poll(() => formNames(page)).toEqual(['Web form', 'Job application'])

    // Another default form, and an archived form
    await page.getByTestId(`forms-menu-${taskId}`).click()
    await page.getByTestId(`forms-default-${taskId}`).click()
    await expect(page.getByTestId(`forms-row-${taskId}`)).toContainText('Default')
    await expect(page.getByTestId(`forms-row-${defaultId}`)).not.toContainText('Default')
    await page.getByTestId(`forms-menu-${defaultId}`).click()
    await page.getByTestId(`forms-archive-${defaultId}`).click()
    await expect(page.getByTestId(`forms-row-${defaultId}`)).toContainText('Archived')

    // A drag changes the order, and a new load has it
    const from = await boxOf(page.getByTestId(`forms-drag-${taskId}`))
    const to = await boxOf(page.getByTestId(`forms-row-${defaultId}`))
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    // The row is lifted: its copy follows the pointer. A long first move before that ends the drag.
    await expect(page.getByTestId(`forms-drag-${taskId}`)).toHaveCount(2)
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 12 })
    await page.mouse.up()
    await expect.poll(() => formNames(page)).toEqual(['Job application', 'Web form'])
    // The new order is the one write of this test with more than one row. It shows before the server has it.
    await expect.poll(() => saves.some(save => JSON.parse(save).length > 1)).toBe(true)
    await page.reload()
    await expect.poll(() => formNames(page)).toEqual(['Job application', 'Web form'])
})

/** Says if the browser asks before a reload or a closed tab. */
const asksOnUnload = (page: Page) =>
    page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
    })

/** Adds a text field, so the editor is dirty. On a phone the properties open in a sheet, which Escape closes. */
async function makeDirty(page: Page, label: string, isPhone: boolean) {
    const [firstPage] = await pageKeys(page)
    await addField(page, firstPage, 'text', label)
    await expect(canvas(page).getByText(label, { exact: true })).toBeVisible()
    if (!isPhone) return
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('form-panel-sheet')).toBeHidden()
}

const VIEWPORTS = [
    { name: 'desktop', size: { width: 1280, height: 800 } },
    { name: 'phone', size: PHONE },
] as const

/** The settings item of the rail, or of the More drawer of a phone. */
async function pressSettings(page: Page, isPhone: boolean) {
    if (!isPhone) return page.getByTestId('nav-settings').click()
    await page.getByTestId('nav-more').click()
    await page.getByTestId('more-drawer').getByText('Settings', { exact: true }).click()
}

const leaveDialog = (page: Page) => ({
    question: page.getByText('Discard changes?', { exact: true }),
    cancel: page.getByRole('button', { name: 'Cancel', exact: true }),
    discard: page.getByRole('button', { name: 'Discard', exact: true }),
    draft: canvas(page).getByText('Draft note', { exact: true }),
})

/** A new form, open in its editor at `viewport`, with what the tests of the question look at. */
async function openGuarded(page: Page, viewport: (typeof VIEWPORTS)[number]) {
    await page.setViewportSize(viewport.size)
    await login(page)
    await openFormsSettings(page)
    const listUrl = page.url()
    const name = uniqueName(`Guard ${viewport.name}`)
    await createForm(page, name)
    const editorUrl = page.url()
    const openForm = () => formRow(page, name).getByText(name, { exact: true }).click()

    const dialog = leaveDialog(page)
    const expectKept = async () => {
        await expect(dialog.question).toBeHidden()
        // the address is the subject: the guard keeps the editor and its address
        await expect(page).toHaveURL(editorUrl)
        await expect(dialog.draft).toBeVisible()
    }
    return { ...dialog, listUrl, editorUrl, openForm, expectKept }
}

// Two tests, because each move on a phone waits for a sheet to come to rest
for (const viewport of VIEWPORTS) {
    // the address is the subject: a move of the history that the guard stops or makes
    test(`asks before the browser Back button leaves a dirty form (${viewport.name})`, async ({
        page,
    }) => {
        const isPhone = viewport.name === 'phone'
        const { question, cancel, discard, draft, listUrl, editorUrl, expectKept } =
            await openGuarded(page, viewport)

        expect(await asksOnUnload(page)).toBe(false)
        await makeDirty(page, 'Draft note', isPhone)
        expect(await asksOnUnload(page)).toBe(true)

        // Browser Back asks, and Cancel keeps the form, its draft and its URL. So does a second Back
        for (let turn = 0; turn < 2; turn++) {
            await page.goBack()
            await expect(question).toBeVisible()
            await cancel.click()
            await expectKept()
        }

        // Discard makes the same move
        await page.goBack()
        await discard.click()
        await expect(page).toHaveURL(listUrl)
        await expect(page.getByTestId('forms-new')).toBeVisible()

        // Browser Forward asks too. Make an entry ahead of the editor first
        await page.goForward()
        await expect(page).toHaveURL(editorUrl)
        await expect(draft).toHaveCount(0)
        await pressSettings(page, isPhone)
        await expect(page.getByTestId('settings-index')).toBeVisible()
        const aheadUrl = page.url()
        await page.goBack()
        await expect(page).toHaveURL(editorUrl)
        // A new change after a return asks again
        await makeDirty(page, 'Draft note', isPhone)
        await page.goForward()
        await expect(question).toBeVisible()
        await cancel.click()
        await expectKept()
        await page.goForward()
        await discard.click()
        await expect(page).toHaveURL(aheadUrl)
        await expect(page.getByTestId('settings-index')).toBeVisible()
    })

    test(`asks before the Back of the header leaves a dirty form (${viewport.name})`, async ({
        page,
    }) => {
        const isPhone = viewport.name === 'phone'
        const { question, cancel, discard, openForm, expectKept } = await openGuarded(
            page,
            viewport
        )

        // The Back of the header asks, and Discard goes to the list
        await makeDirty(page, 'Draft note', isPhone)
        await page.getByTestId('form-back').click()
        await expect(question).toBeVisible()
        await cancel.click()
        await expectKept()
        await page.getByTestId('form-back').click()
        await discard.click()
        await expect(page.getByTestId('forms-new')).toBeVisible()

        // A form just saved does not ask
        await openForm()
        await makeDirty(page, 'Kept note', isPhone)
        await saveForm(page)
        expect(await asksOnUnload(page)).toBe(false)
        await page.goBack()
        await expect(page.getByTestId('forms-new')).toBeVisible()
        await expect(question).toHaveCount(0)
    })
}

// The ways out of the form that are in the rail and in the More drawer
const LINKS = [
    {
        name: 'the settings item',
        viewport: VIEWPORTS[0],
        press: (page: Page) => pressSettings(page, false),
        target: 'settings-index',
    },
    {
        name: 'the home item',
        viewport: VIEWPORTS[0],
        press: (page: Page) => page.getByTestId('nav-home').click(),
        // The home sends on to the first package: the fixture `shortcutstub`
        target: 'shortcutstub-landing',
    },
    {
        name: 'Settings in the More drawer',
        viewport: VIEWPORTS[1],
        press: (page: Page) => pressSettings(page, true),
        target: 'settings-index',
    },
]

for (const link of LINKS) {
    // the address is the subject: a way out that the guard stops leaves it on the editor
    test(`asks before ${link.name} leaves a dirty form`, async ({ page }) => {
        await page.setViewportSize(link.viewport.size)
        await login(page)
        await openFormsSettings(page)
        await createForm(page, uniqueName('Guard link'))
        const editorUrl = page.url()
        const { question, cancel, discard, draft } = leaveDialog(page)
        await makeDirty(page, 'Draft note', link.viewport.name === 'phone')

        await link.press(page)
        await expect(question).toBeVisible()
        await cancel.click()
        await expect(question).toBeHidden()
        await expect(page).toHaveURL(editorUrl)
        await expect(draft).toBeVisible()
        await link.press(page)
        await discard.click()
        await expect(page.getByTestId(link.target)).toBeVisible()
    })
}

/** Two steps before the editor: its forms list is one step, and the list of hosts is the second one. */
async function expectHostList(page: Page) {
    await expect(page.getByTestId('forms-host-core:web_form')).toBeVisible()
    await expect(page.getByTestId('forms-new')).toHaveCount(0)
}

// the address is the subject: a jump that the guard stops leaves it on the editor
test('asks before a jump of two steps in the history, and Discard makes the whole jump', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Guard jump'))
    const editorUrl = page.url()
    const { question, cancel, discard, draft } = leaveDialog(page)
    await makeDirty(page, 'Draft note', false)

    const jump = () => page.evaluate(() => window.history.go(-2))
    await jump()
    await expect(question).toBeVisible()
    await cancel.click()
    await expect(page).toHaveURL(editorUrl)
    await expect(draft).toBeVisible()
    await jump()
    await discard.click()
    await expectHostList(page)
})

// the address is the subject: two presses of Back that the guard stops leave it on the editor
test('asks once for two presses of Back that come before the answer of the first', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Guard twice'))
    const editorUrl = page.url()
    const { question, cancel, discard, draft } = leaveDialog(page)
    await makeDirty(page, 'Draft note', false)

    const twice = () =>
        page.evaluate(() => {
            window.history.back()
            window.history.back()
        })
    await twice()
    await expect(question).toBeVisible()
    await expect(page).toHaveURL(editorUrl)
    await cancel.click()
    await expect(draft).toBeVisible()
    await expect(page).toHaveURL(editorUrl)

    // Discard makes the move of both presses: two steps back is the list of hosts
    await twice()
    await discard.click()
    await expectHostList(page)
})

// the address is the subject: the guard keeps the history on the editor, with entries behind and ahead of it
test('three presses of Back go back also when there is a page ahead', async ({ page }) => {
    // Three entries before the editor. A press of the open page adds none, so the first one is another page.
    await login(page, { startAt: '/a/help' })
    await pressSettings(page, false)
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await openFormsSettings(page)
    await createForm(page, uniqueName('Guard ahead'))
    const editorUrl = page.url()
    const { question, discard } = leaveDialog(page)
    // Entries ahead of the editor: the steps back of the guard can go past it
    await pressSettings(page, false)
    await settingsLink(page, 'Forms').click()
    // The list of hosts, so that the history has one entry for this press
    await expect(page.getByTestId('forms-host-core:web_form')).toBeVisible()
    await page.goBack()
    await page.goBack()
    await expect(page).toHaveURL(editorUrl)
    await makeDirty(page, 'Draft note', false)

    const place = () => page.evaluate(() => window.navigation.currentEntry?.index ?? -1)
    const own = await place()
    await page.evaluate(() => {
        for (let press = 0; press < 3; press++) window.history.back()
    })
    await expect(question).toBeVisible()
    await expect(page).toHaveURL(editorUrl)
    await discard.click()
    await expect.poll(place).toBe(own - 3)
})

// the address is the subject: the tabs and the preview stay on the address of the editor
test('a dirty form that stays on the screen asks nothing', async ({ page }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Guard stays'))
    const editorUrl = page.url()
    const { question, draft } = leaveDialog(page)
    await makeDirty(page, 'Draft note', false)

    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-tab-fields').click()
    await page.getByTestId('form-preview').click()
    await expect(page.getByTestId('form-preview-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('form-preview-dialog')).toBeHidden()
    await expect(draft).toBeVisible()
    await expect(page).toHaveURL(editorUrl)
    await expect(question).toHaveCount(0)
})

test('signs out from a dirty form', async ({ page }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueName('Guard sign out'))
    await makeDirty(page, 'Draft note', false)
    await signOut(page)
    // At a sign-out the client sends on the socket that it just closed, and the browser logs this line for each send
    const closed = 'WebSocket is already in CLOSING or CLOSED state.'
    errors.splice(0, errors.length, ...errors.filter(error => error !== closed))
})

// The list changes its rows when a form opens. The gesture of a changed row is set up one frame later, and the library
// failed there when the list was gone by then
test('presses a row at once after the list shows', async ({ page }) => {
    await login(page)
    await openFormsSettings(page)
    const name = uniqueName('Row at once')
    await createForm(page, name)
    for (let round = 0; round < 5; round++) {
        await page.goBack()
        await formRow(page, name).locator('[data-testid^="forms-open-"]').click()
        await expect(page.getByTestId('form-editor')).toBeVisible()
    }
})

test('a form that another admin adds shows in the list', async ({ page, newMember, browser }) => {
    await login(page)
    await openFormsSettings(page)
    const admin = await newMember('admin')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, admin.email, admin.password)
    await openFormsSettings(other)

    // A form that arrives under an open row menu: the menu still acts on its own row
    const own = uniqueName('Own')
    await createForm(page, own)
    await page.getByTestId('form-back').click()
    const ownId = await formIdOf(page, own)
    await page.getByTestId(`forms-menu-${ownId}`).click()

    const name = uniqueName('Shared')
    await createForm(other, name)
    // The list of the first admin does not load again
    await expect(formRow(page, name)).toBeVisible()
    await page.getByTestId(`forms-archive-${ownId}`).click()
    await expect(page.getByTestId(`forms-row-${ownId}`)).toContainText('Archived')
    await expect(formRow(page, name)).not.toContainText('Archived')

    // The form changes while the first admin edits it: the editor says so, and Reload shows the change
    await page.getByTestId(`forms-open-${await formIdOf(page, name)}`).click()
    await expect(page.getByTestId('form-editor')).toBeVisible()
    const [firstPage] = await pageKeys(other)
    await addField(other, firstPage, 'text', 'From another')
    await saveForm(other)
    await expect(page.getByTestId('form-changed-elsewhere')).toBeVisible()
    await page.getByTestId('form-reload').click()
    await expect(canvas(page).getByTestId('form-field-from_another')).toBeVisible()
    await expect(page.getByTestId('form-changed-elsewhere')).toHaveCount(0)

    // The form goes while the first admin has it open
    await other.getByTestId('form-back').click()
    const sharedId = await formIdOf(other, name)
    await other.getByTestId(`forms-menu-${sharedId}`).click()
    await other.getByTestId(`forms-delete-${sharedId}`).click()
    await other.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByTestId('form-not-found')).toBeVisible()

    // Rename, Make default and Delete stay on their row too, when another form arrives under the menu
    await page.getByTestId('form-back').click()
    const arriveUnderMenu = async () => {
        await page.getByTestId(`forms-menu-${ownId}`).click()
        const arrived = uniqueName('Under')
        await createForm(other, arrived)
        await expect(formRow(page, arrived)).toBeVisible()
        await other.getByTestId('form-back').click()
    }
    await page.getByTestId(`forms-menu-${ownId}`).click()
    await page.getByTestId(`forms-archive-${ownId}`).click()
    await expect(page.getByTestId(`forms-row-${ownId}`)).not.toContainText('Archived')
    await arriveUnderMenu()
    await page.getByTestId(`forms-rename-${ownId}`).click()
    await expect(page.getByRole('textbox', { name: 'Rename form', exact: true })).toHaveValue(own)
    await page.keyboard.press('Escape')
    const previousDefault = await formIdOf(page, 'Web form')
    await arriveUnderMenu()
    await page.getByTestId(`forms-default-${ownId}`).click()
    await expect(page.getByTestId(`forms-row-${ownId}`)).toContainText('Default')
    // The other tests of this server expect the first form to be the default
    await page.getByTestId(`forms-menu-${previousDefault}`).click()
    await page.getByTestId(`forms-default-${previousDefault}`).click()
    await expect(page.getByTestId(`forms-row-${previousDefault}`)).toContainText('Default')
    await arriveUnderMenu()
    await page.getByTestId(`forms-delete-${ownId}`).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByTestId(`forms-row-${ownId}`)).toBeHidden()
    await context.close()
})

test('a member and a guest do not get the editor at its address', async ({ page, newMember }) => {
    await login(page)
    await openFormsSettings(page)
    const address = `/a/settings/forms/${await formIdOf(page, 'Web form')}`
    for (const role of ['member', 'guest'] as const) {
        const user = await newMember(role)
        await clearSession(page)
        await loginAs(page, user.email, user.password, { startAt: address })
        await expect(
            page.getByText('Only an owner or admin can change this.', { exact: true })
        ).toBeVisible()
        await expect(page.getByTestId('form-editor')).toHaveCount(0)
    }
})

test('a member has no Forms item in Settings', async ({ page }) => {
    await login(page)
    await openSettings(page)
    await expect(settingsLink(page, 'Forms')).toBeVisible()
    const member = await signInAsCollaborator(page)
    await openSettings(member.page)
    // Until the role is known, the page has no Forms item for anybody
    await expect(settingsLink(member.page, 'Labels')).toBeVisible()
    await expect(member.page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(settingsLink(member.page, 'Forms')).toHaveCount(0)
    await member.close()

    // The address of the screen says who can change it
    await clearSession(page)
    const direct = await signInAsCollaborator(page, { startAt: '/a/settings/forms' })
    await expect(
        direct.page.getByText('Only an owner or admin can change this.', { exact: true })
    ).toBeVisible()
    await direct.close()
})
