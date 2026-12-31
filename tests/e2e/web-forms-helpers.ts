// The builder of forms, as an owner or admin drives it. Settings → Forms.
import { expect, type Locator, type Page } from '@playwright/test'
import { openSettingsItem } from './helpers'

/** The errors of the console of one page, and the errors that nothing caught. */
export function watchErrors(page: Page): string[] {
    const errors: string[] = []
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
    return errors
}

/** From the list of hosts, which shows when the fixture package with hosts is there, to the forms of one. */
export async function pickFormHost(page: Page, host = 'core:web_form'): Promise<void> {
    await page.getByTestId(`forms-host-${host}`).click()
    await expect(page.getByTestId('forms-new')).toBeVisible()
}

export async function openFormsSettings(page: Page, host?: string): Promise<void> {
    await openSettingsItem(page, 'Forms')
    await pickFormHost(page, host)
}

export const formRow = (page: Page, name: string): Locator =>
    page
        .locator('[data-testid^="forms-row-"]')
        .filter({ has: page.getByText(name, { exact: true }) })

export async function formIdOf(page: Page, name: string): Promise<string> {
    const testId = await formRow(page, name).getAttribute('data-testid')
    if (!testId) throw new Error(`no row for form ${name}`)
    return testId.replace('forms-row-', '')
}

/** Answers a PromptDialog, which puts the focus in its input. The title of the dialog is the label of the input. */
export async function answerPrompt(page: Page, title: string, value: string): Promise<void> {
    const input = page.getByRole('textbox', { name: title, exact: true })
    await expect(input).toBeFocused()
    await input.fill(value)
    await input.press('Enter')
    await expect(input).toBeHidden()
}

export async function createForm(page: Page, name: string): Promise<void> {
    await page.getByTestId('forms-new').click()
    await answerPrompt(page, 'New form', name)
    await expect(page.getByTestId('form-editor')).toBeVisible()
}

/** The canvas of the editor, not the picture of the form in the Rules tab. */
export const canvas = (page: Page): Locator => page.getByTestId('form-canvas')

export async function pageKeys(page: Page): Promise<string[]> {
    const headers = canvas(page).locator('[data-testid^="form-page-header-"]')
    await expect(headers.first()).toBeVisible()
    const ids = await headers.evaluateAll(els =>
        els.map(el => el.getAttribute('data-testid') ?? '')
    )
    return ids.map(id => id.replace('form-page-header-', ''))
}

export async function addField(
    page: Page,
    pageKey: string,
    kind: string,
    label: string
): Promise<void> {
    await page.getByTestId(`form-add-field-${pageKey}`).click()
    await page.getByTestId(`form-kind-${kind}`).click()
    await answerPrompt(page, 'Field label', label)
}

/** Picks a row of a chip menu of the builder: the chip, then the `${testID}-${id}` item. */
export async function pick(page: Page, testId: string, id: string): Promise<void> {
    await page.getByTestId(testId).click()
    await page.getByTestId(`${testId}-${id}`).click()
}

/** Saves, and waits for the answer of the server: the button says "Saving…" until then. */
export async function saveForm(page: Page): Promise<void> {
    const save = page.getByTestId('form-save')
    await save.click()
    await expect(save).toBeDisabled()
    await expect(save).toContainText('Save')
    await expect(page.getByTestId('form-errors')).toHaveCount(0)
}

/** Field keys in canvas order on one page. Drop bars and inputs share the prefix, so match whole ids. */
export async function fieldOrder(page: Page, pageKey: string): Promise<string[]> {
    const ids = await canvas(page)
        .getByTestId(`form-page-${pageKey}`)
        .locator('[data-testid^="form-field-"]')
        .evaluateAll(els => els.map(el => el.getAttribute('data-testid') ?? ''))
    return ids.filter(id => /^form-field-[a-z0-9_]+$/.test(id)).map(id => id.slice(11))
}

/** The panel of the selected field. */
export const properties = (page: Page): Locator => page.getByTestId('form-properties')

/** The control of the properties panel for `fields.<i>.<suffix>`, at each index of the field. */
export const propControl = (page: Page, suffix: string): Locator =>
    properties(page).locator(`[data-testid$=".${suffix}"]`)

export async function select(page: Page, key: string, label: string): Promise<void> {
    await canvas(page).getByTestId(`form-field-${key}`).getByText(label, { exact: true }).click()
    await expect(properties(page).getByTestId('form-prop-key')).toContainText(key)
}

export async function setWidth(page: Page, key: string, label: string, width: string) {
    await select(page, key, label)
    await propControl(page, `width-${width}`).click()
}

const COLUMN_NOUNS: Record<string, string> = {
    computed: 'calculated',
    select: 'choice list',
    user: 'person',
}

export async function addColumn(page: Page, kind: string, label: string): Promise<void> {
    await properties(page).getByTestId('form-column-add').click()
    await page.getByTestId(`form-column-kind-${kind}`).click()
    await answerPrompt(page, `Name the ${COLUMN_NOUNS[kind] ?? kind} column`, label)
    await expect(properties(page).getByTestId('form-column-settings')).toBeVisible()
}

export async function columnOrder(page: Page): Promise<string[]> {
    const ids = await properties(page)
        .locator('[data-testid^="form-column-"][data-testid$="-edit"]')
        .evaluateAll(els => els.map(el => el.getAttribute('data-testid') ?? ''))
    return ids.map(id => id.replace(/^form-column-/, '').replace(/-edit$/, ''))
}
