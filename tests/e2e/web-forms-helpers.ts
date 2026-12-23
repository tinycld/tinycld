// The builder of forms, as an owner or admin drives it. Settings → Forms.
import { expect, type Locator, type Page } from '@playwright/test'
import { openSettingsItem } from './helpers'

export async function openFormsSettings(page: Page): Promise<void> {
    await openSettingsItem(page, 'Forms')
    await expect(page.getByTestId('forms-new')).toBeVisible()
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
