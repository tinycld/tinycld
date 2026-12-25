// A record form with a table, against the Order host of the fixture package `formsstub`: lines with an Item cell that the
// package draws (a choice sets the rate), Qty, Rate, a computed Amount and a computed Subtotal. A reload shows that the
// rows reached the server, and not only the store of the page.
import type { Page } from '@playwright/test'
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
import { login, navigateToPackage } from './helpers'

async function openRecords(page: Page) {
    await login(page)
    await navigateToPackage(page, 'formsstub')
}

async function reloadOrder(page: Page, name: string) {
    await page.reload()
    await openOrder(page, name)
}

test.describe('forms table', () => {
    test('adds, fills, reorders by keyboard, removes and saves rows', async ({ page }) => {
        const name = uniqueRecord('Order')
        await openRecords(page)

        await startOrder(page, name)
        const first = await addLine(page)
        const second = await addLine(page)

        await pickItem(page, first, 'widget')
        await cell(page, first, 'qty').fill('2')
        await pickItem(page, second, 'gadget')
        await cell(page, second, 'qty').fill('1')
        await expect(cell(page, first, 'amount')).toHaveText('10.00')
        await expect(cell(page, second, 'amount')).toHaveText('7.50')
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('17.50')

        // The row menu button is the row's one Tab stop: open it from the keyboard.
        await page.getByTestId(`form-table-lines-menu-${second}`).focus()
        await page.keyboard.press('Enter')
        await page.getByTestId('form-table-lines-menu-up').click()
        await expect.poll(() => rowIds(page)).toEqual([second, first])
        // Focus stays on the moved row's menu button, so a keyboard user can move it again.
        await expect(page.getByTestId(`form-table-lines-menu-${second}`)).toBeFocused()

        await createOrder(page)
        await openOrder(page, name)
        await expect.poll(() => rowIds(page)).toEqual([second, first])
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('17.50')

        await rowMenu(page, first, 'remove')
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('7.50')
        await saveOrder(page)

        await reloadOrder(page, name)
        await expect.poll(() => rowIds(page)).toEqual([second])
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('7.50')
        await expect(cell(page, second, 'rate')).toHaveValue('7.5')
    })

    test('a second save right after adding a row updates that row, not a copy', async ({
        page,
    }) => {
        const name = uniqueRecord('Order')
        await openRecords(page)
        await startOrder(page, name)
        await createOrder(page)
        await openOrder(page, name)

        const row = await addLine(page)
        await pickItem(page, row, 'widget')
        await cell(page, row, 'qty').fill('1')
        await saveOrder(page)

        // A second insert of the row would be refused, and a new row would be a second one below
        await cell(page, row, 'qty').fill('3')
        await expect(page.getByTestId('formsstub-order-saved')).toHaveCount(0)
        await saveOrder(page)

        await reloadOrder(page, name)
        await expect.poll(() => rowIds(page)).toEqual([row])
        await expect(cell(page, row, 'amount')).toHaveText('15.00')
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('15.00')
    })

    test('the row keys move, duplicate and remove a row and open its menu', async ({ page }) => {
        await openRecords(page)
        await startOrder(page, uniqueRecord('Order'))
        const first = await addLine(page)
        const second = await addLine(page)
        await cell(page, second, 'qty').click()
        await expect(cell(page, second, 'qty')).toBeFocused()

        await page.keyboard.press('ControlOrMeta+Alt+ArrowUp')
        await expect.poll(() => rowIds(page)).toEqual([second, first])
        await expect(cell(page, second, 'qty')).toBeFocused()
        await page.keyboard.press('ControlOrMeta+Alt+ArrowDown')
        await expect.poll(() => rowIds(page)).toEqual([first, second])
        await expect(cell(page, second, 'qty')).toBeFocused()

        await page.keyboard.press('ControlOrMeta+Alt+d')
        await expect.poll(async () => (await rowIds(page)).length).toBe(3)
        const [, , copy = ''] = await rowIds(page)
        await expect(page.getByTestId(`form-table-lines-${copy}-qty`)).toBeFocused()
        await page.keyboard.press('ControlOrMeta+Alt+Backspace')
        await expect.poll(() => rowIds(page)).toEqual([first, second])

        // The ends of the table: the first row cannot move up, and the last one cannot move down
        await cell(page, first, 'qty').click()
        await page.keyboard.press('Alt+m')
        const up = page.getByTestId('form-table-lines-menu-up')
        const down = page.getByTestId('form-table-lines-menu-down')
        await expect(up).toHaveAttribute('aria-disabled', 'true')
        await expect(down).not.toHaveAttribute('aria-disabled', 'true')
        await page.keyboard.press('Escape')
        await expect(up).toHaveCount(0)
        await page.getByTestId(`form-table-lines-menu-${second}`).click()
        await expect(down).toHaveAttribute('aria-disabled', 'true')
        await expect(up).not.toHaveAttribute('aria-disabled', 'true')
    })

    test('Enter in the last row of a column that adds rows makes the next row', async ({
        page,
    }) => {
        await openRecords(page)
        await startOrder(page, uniqueRecord('Order'))
        const first = await addLine(page)
        const second = await addLine(page)

        // Not the last row: nothing is added
        await cell(page, first, 'qty').press('Enter')
        await cell(page, second, 'qty').press('Enter')
        await expect.poll(async () => (await rowIds(page)).length).toBe(3)
        await expect.poll(async () => (await rowIds(page)).slice(0, 2)).toEqual([first, second])
    })

    test('adds a row of each kind, by menu and by key, and keeps each after a reload', async ({
        page,
    }) => {
        const name = uniqueRecord('Order')
        await openRecords(page)
        await startOrder(page, name)
        const item = await addLine(page)
        await pickItem(page, item, 'widget')
        await cell(page, item, 'qty').fill('2')

        await page.getByTestId('form-table-lines-add-more').click()
        const menuItem = page.getByTestId('form-table-lines-add-text')
        await expect(menuItem).toContainText('Text line')
        await expect(menuItem).toContainText(/(⌥|Alt\+)T/)
        await menuItem.click()
        await expect.poll(async () => (await rowIds(page)).length).toBe(2)
        const [, last = ''] = await rowIds(page)
        // A text row has its one cell, and no cell of an item row
        await expect(cell(page, last, 'note')).toBeFocused()
        for (const column of ['qty', 'rate', 'amount'])
            await expect(cell(page, last, column)).toHaveCount(0)
        await expect(page.getByTestId(`formsstub-item-${last}-widget`)).toHaveCount(0)
        await expect(cell(page, item, 'note')).toHaveCount(0)

        // Its note is required
        await page.getByTestId('formsstub-order-create').click()
        await expect(page.getByText('Note is required').first()).toBeVisible()
        await cell(page, last, 'note').fill('Delivery in May')

        // The key adds a row of the kind below the row that has the focus
        await cell(page, item, 'qty').click()
        await page.keyboard.press('Alt+t')
        await expect.poll(async () => (await rowIds(page)).length).toBe(3)
        const [, middle = ''] = await rowIds(page)
        await expect.poll(() => rowIds(page)).toEqual([item, middle, last])
        await cell(page, middle, 'note').fill('Spare parts')

        await createOrder(page)
        await openOrder(page, name)
        await reloadOrder(page, name)
        await expect.poll(() => rowIds(page)).toEqual([item, middle, last])
        await expect(cell(page, item, 'amount')).toHaveText('10.00')
        await expect(cell(page, middle, 'note')).toHaveValue('Spare parts')
        await expect(cell(page, last, 'note')).toHaveValue('Delivery in May')
        await expect(cell(page, last, 'qty')).toHaveCount(0)
        await expect(page.getByTestId('form-input-subtotal')).toHaveText('10.00')
    })

    test('a required cell left empty blocks Create and names the column', async ({ page }) => {
        await openRecords(page)
        await startOrder(page, uniqueRecord('Order'))
        await addLine(page)
        await page.getByTestId('formsstub-order-create').click()
        // Once in the error summary and once under the Item cell of the package
        await expect(page.getByText('Item is required')).toHaveCount(2)
        await expect(page.getByTestId('formsstub-order-create')).toBeVisible()
    })

    // The package keeps a line whose Item is Gadget (its `canRemoveRow`), and its `lines` table has the row keys
    test('a kept row offers no Duplicate or Remove, by menu or key; another row does', async ({
        page,
    }) => {
        await openRecords(page)
        await startOrder(page, uniqueRecord('Order'))
        const free = await addLine(page)
        const kept = await addLine(page)
        await pickItem(page, free, 'widget')
        await pickItem(page, kept, 'gadget')

        await page.getByTestId(`form-table-lines-menu-${kept}`).click()
        for (const action of ['insert-above', 'insert-below', 'up', 'down'])
            await expect(page.getByTestId(`form-table-lines-menu-${action}`)).toBeVisible()
        await expect(page.getByTestId('form-table-lines-menu-duplicate')).toHaveCount(0)
        await expect(page.getByTestId('form-table-lines-menu-remove')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('form-table-lines-menu-up')).toHaveCount(0)

        const keptQty = page.getByTestId(`form-table-lines-${kept}-qty`)
        await keptQty.click()
        await expect(keptQty).toBeFocused()
        await page.keyboard.press('ControlOrMeta+Alt+Backspace')
        await page.keyboard.press('ControlOrMeta+Alt+d')
        await expect.poll(() => rowIds(page)).toEqual([free, kept])

        await page.getByTestId(`form-table-lines-menu-${free}`).click()
        await expect(page.getByTestId('form-table-lines-menu-duplicate')).toBeVisible()
        await expect(page.getByTestId('form-table-lines-menu-remove')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('form-table-lines-menu-remove')).toHaveCount(0)

        const freeQty = page.getByTestId(`form-table-lines-${free}-qty`)
        await freeQty.click()
        await expect(freeQty).toBeFocused()
        await page.keyboard.press('ControlOrMeta+Alt+Backspace')
        // Had either key acted on the kept row, it would be gone or copied here.
        await expect.poll(() => rowIds(page)).toEqual([kept])
    })
})

/** The Order host's header slots, in order (forms-host stub `lines`). */
const SLOTS = ['item', 'qty', 'rate', 'amount'] as const

/** The px floors the stub gives Qty, Rate and Amount: a NumberInput stepper needs ≈130 px plus its digits. */
const FLOORS = { qty: 170, rate: 170, amount: 112 } as const

/** The number cells whose stepper and value must fit their slot. */
const STEPPED = ['qty', 'rate'] as const

interface Box {
    left: number
    right: number
    width: number
}

interface Stepper {
    /** The − button, the input and the + button. */
    parts: Record<'decrease' | 'input' | 'increase', Box>
    value: string
    scrollWidth: number
    clientWidth: number
}

interface RowCells {
    /** The Amount figure's height and its computed line height. */
    amount: { height: number; lineHeight: number }
    steppers: Record<string, Stepper>
}

interface GridLayout {
    /** Header slot boxes by column key. */
    head: Record<string, Box>
    /** Row slot boxes by row id, then column key. */
    rows: Record<string, Record<string, Box>>
    /** Grid row widths by row id. */
    rowWidth: Record<string, number>
    /** The cells inside each row's slots, by row id. */
    cells: Record<string, RowCells>
}

/** Reads the wide grid's header and row slot boxes, and the cells in them, in one pass. */
async function gridLayout(page: Page, ids: string[]): Promise<GridLayout> {
    return page.evaluate(
        ({ ids, slots, stepped }) => {
            const NONE = { left: Number.NaN, right: Number.NaN, width: Number.NaN }
            const rect = (el: Element | null | undefined) => {
                if (!el) return NONE
                const r = el.getBoundingClientRect()
                return { left: r.left, right: r.right, width: r.width }
            }
            const byId = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)
            const head = Object.fromEntries(
                slots.map(k => [k, rect(byId(`form-table-lines-head-${k}`))])
            )
            const rows = Object.fromEntries(
                ids.map(id => [
                    id,
                    Object.fromEntries(
                        slots.map(k => [k, rect(byId(`form-table-lines-slot-${id}-${k}`))])
                    ),
                ])
            )
            const rowWidth = Object.fromEntries(
                ids.map(id => [id, rect(byId(`form-table-lines-row-${id}`)).width])
            )
            const cellsOf = (id: string) => {
                const figure = byId(`form-table-lines-${id}-amount`)
                const style = figure ? getComputedStyle(figure) : null
                const fontSize = style ? Number.parseFloat(style.fontSize) : Number.NaN
                const parsed = style ? Number.parseFloat(style.lineHeight) : Number.NaN
                // A line height of `normal` is about 1.2 × the font size.
                const lineHeight = Number.isNaN(parsed) ? fontSize * 1.2 : parsed
                // The text's own height: the figure's box less its vertical padding and border.
                const inset = style
                    ? [
                          style.paddingTop,
                          style.paddingBottom,
                          style.borderTopWidth,
                          style.borderBottomWidth,
                      ].reduce((sum, v) => sum + (Number.parseFloat(v) || 0), 0)
                    : 0
                const amount = {
                    height: figure ? figure.getBoundingClientRect().height - inset : Number.NaN,
                    lineHeight,
                }
                const stepperOf = (key: string) => {
                    const slot = byId(`form-table-lines-slot-${id}-${key}`)
                    const input = byId(`form-table-lines-${id}-${key}`)
                    const value = input instanceof HTMLInputElement ? input.value : ''
                    return {
                        parts: {
                            decrease: rect(slot?.querySelector('[aria-label^="Decrease"]')),
                            input: rect(input),
                            increase: rect(slot?.querySelector('[aria-label^="Increase"]')),
                        },
                        value,
                        scrollWidth: input?.scrollWidth ?? Number.NaN,
                        clientWidth: input?.clientWidth ?? Number.NaN,
                    }
                }
                const steppers = Object.fromEntries(stepped.map(k => [k, stepperOf(k)]))
                return { amount, steppers }
            }
            const cells = Object.fromEntries(ids.map(id => [id, cellsOf(id)]))
            return { head, rows, rowWidth, cells }
        },
        { ids, slots: [...SLOTS], stepped: [...STEPPED] }
    )
}

/** The edges of each header slot that differ from the row slot under it by more than 0.5 px. */
function misaligned(layout: GridLayout): string[] {
    const off: string[] = []
    for (const [id, slots] of Object.entries(layout.rows)) {
        for (const key of SLOTS) {
            const head = layout.head[key]
            const slot = slots[key]
            const ok =
                Math.abs(head.left - slot.left) <= 0.5 && Math.abs(head.right - slot.right) <= 0.5
            if (!ok)
                off.push(
                    `${id}/${key}: head ${head.left}-${head.right}, row ${slot.left}-${slot.right}`
                )
        }
    }
    return off
}

/** Every slot, in every row, narrower than its floor. */
function underFloor(layout: GridLayout): string[] {
    const off: string[] = []
    for (const [id, slots] of Object.entries(layout.rows)) {
        for (const [key, floor] of Object.entries(FLOORS)) {
            if (!(slots[key].width >= floor - 0.5))
                off.push(`${id}/${key} ${slots[key].width} < ${floor}`)
        }
    }
    return off
}

/** The key of the widest slot in a row. */
function widest(layout: GridLayout, id: string): string {
    const slots = layout.rows[id]
    return SLOTS.reduce((a, b) => (slots[b].width > slots[a].width ? b : a))
}

/**
 * What does not fit in each row: an Amount figure on more than one line, a
 * Qty / Rate input that hides part of its value or holds another value than
 * the one typed, a stepper part (−, input, +) outside its own slot.
 */
function cellsNotFitting(
    layout: GridLayout,
    typed: Record<string, Record<(typeof STEPPED)[number], string>>
): string[] {
    const off: string[] = []
    for (const [id, cells] of Object.entries(layout.cells)) {
        const { height, lineHeight } = cells.amount
        if (!(height <= lineHeight * 1.5))
            off.push(`${id}/amount ${height}px tall, line ${lineHeight}px`)
        for (const key of STEPPED) {
            const stepper = cells.steppers[key]
            const slot = layout.rows[id][key]
            if (stepper.value !== typed[id][key])
                off.push(`${id}/${key} value "${stepper.value}" != "${typed[id][key]}"`)
            if (!(stepper.scrollWidth <= stepper.clientWidth))
                off.push(
                    `${id}/${key} input scroll ${stepper.scrollWidth} > ${stepper.clientWidth}`
                )
            for (const [part, b] of Object.entries(stepper.parts)) {
                const inside = b.left >= slot.left - 0.5 && b.right <= slot.right + 0.5
                if (!inside)
                    off.push(
                        `${id}/${key} ${part} ${b.left}-${b.right} outside ${slot.left}-${slot.right}`
                    )
            }
        }
    }
    return off
}

test.describe('forms-table: column widths', () => {
    test('keeps column floors, gives free width to the weighted column and aligns the header with the rows', async ({
        page,
    }) => {
        await openRecords(page)
        const height = page.viewportSize()?.height ?? 720

        await startOrder(page, uniqueRecord('Order'))
        const first = await addLine(page)
        const second = await addLine(page)
        const ids = [first, second]
        const typed = {
            [first]: { qty: '1000', rate: '1890' },
            [second]: { qty: '250', rate: '1234' },
        }
        await pickItem(page, first, 'widget')
        await pickItem(page, second, 'gadget')
        for (const id of ids) {
            await page.getByTestId(`form-table-lines-${id}-qty`).fill(typed[id].qty)
            await page.getByTestId(`form-table-lines-${id}-rate`).fill(typed[id].rate)
        }
        await expect(page.getByTestId(`form-table-lines-${first}-amount`)).toHaveText('1890000.00')
        await expect(page.getByTestId(`form-table-lines-${second}-amount`)).toHaveText('308500.00')

        const at: Record<number, GridLayout> = {}
        for (const width of [911, 1280]) {
            await page.setViewportSize({ width, height })
            await expect(page.getByTestId('form-table-lines-grid')).toBeVisible()
            await expect.poll(async () => misaligned(await gridLayout(page, ids))).toEqual([])
            await expect
                .poll(async () => cellsNotFitting(await gridLayout(page, ids), typed))
                .toEqual([])
            await expect.poll(async () => underFloor(await gridLayout(page, ids))).toEqual([])
            await expect.poll(async () => widest(await gridLayout(page, ids), first)).toBe('item')
            at[width] = await gridLayout(page, ids)
        }

        // The width the grid row gains from 911 to 1280 goes mostly to the weighted Item column.
        const itemGain = at[1280].rows[first].item.width - at[911].rows[first].item.width
        const rowGain = at[1280].rowWidth[first] - at[911].rowWidth[first]
        expect(rowGain).toBeGreaterThan(0)
        expect(itemGain).toBeGreaterThanOrEqual(rowGain / 2)

        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.getByTestId('form-table-lines-cards')).toBeVisible()
        await expect.poll(() => rowIds(page)).toEqual(ids)
        await expect
            .poll(() =>
                page.locator('[data-testid^="form-table-lines-"]').evaluateAll(els =>
                    els
                        .map(el => ({
                            id: el.getAttribute('data-testid'),
                            r: el.getBoundingClientRect(),
                        }))
                        .filter(({ r }) => r.width > 0 && (r.left < -0.5 || r.right > 390.5))
                        .map(({ id }) => id)
                )
            )
            .toEqual([])
    })
})
