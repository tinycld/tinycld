// The record forms of the fixture package `formsstub`, on its page `/a/formsstub`.
import { expect, type Locator, type Page } from '@playwright/test'

export const uniqueRecord = (prefix: string) => `${prefix} ${Date.now()}`

export async function rowIds(page: Page): Promise<string[]> {
    const ids = await page
        .locator('[data-testid^="form-table-lines-row-"]')
        .evaluateAll(els => els.map(el => el.getAttribute('data-testid') ?? ''))
    return ids.map(id => id.replace('form-table-lines-row-', ''))
}

export const cell = (page: Page, row: string, column: string): Locator =>
    page.getByTestId(`form-table-lines-${row}-${column}`)

export const pickItem = (page: Page, row: string, item: 'widget' | 'gadget') =>
    page.getByTestId(`formsstub-item-${row}-${item}`).click()

export async function openOrder(page: Page, name: string) {
    await page.getByTestId('formsstub-order-list').getByText(name, { exact: true }).click()
    await expect(page.getByTestId('form-input-name')).toHaveValue(name)
    await expect(page.getByTestId('form-input-lines')).toBeVisible()
}

export async function startOrder(page: Page, name: string) {
    await page.getByTestId('formsstub-order-new').click()
    await page.getByTestId('form-input-name').fill(name)
}

/** Adds one line at the end and gives its id. */
export async function addLine(page: Page): Promise<string> {
    const before = await rowIds(page)
    await page.getByTestId('form-table-lines-add').click()
    await expect.poll(async () => (await rowIds(page)).length).toBe(before.length + 1)
    const added = (await rowIds(page)).find(id => !before.includes(id))
    if (added === undefined) throw new Error('no line was added')
    return added
}

export async function createOrder(page: Page) {
    await page.getByTestId('formsstub-order-create').click()
    await expect(page.getByTestId('formsstub-order-create')).toHaveCount(0)
}

/** Saves the open order, and waits for the answer of the server. */
export async function saveOrder(page: Page) {
    await page.getByTestId('formsstub-order-save').click()
    await expect(page.getByTestId('formsstub-order-saved')).toBeVisible()
}

export async function rowMenu(page: Page, row: string, action: string) {
    await page.getByTestId(`form-table-lines-menu-${row}`).click()
    await page.getByTestId(`form-table-lines-menu-${action}`).click()
}
