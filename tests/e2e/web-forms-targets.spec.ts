/** On a phone each button of the builder and of the public page of a form is a target for a finger. */
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'
import { pickFile, publishDraft, RESUME, visitAnonymously } from './public-form-helpers'
import {
    addColumn,
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    pick,
    saveForm,
    select,
} from './web-forms-helpers'

test.use({ hasTouch: true, isMobile: true })

/** 44 pt, less what the layout rounds away. */
const SMALLEST = 43.5

/** The buttons under `root` that are smaller than a finger, each with what names it. */
async function smallButtons(page: Page, root: string): Promise<string[]> {
    const buttons = page.locator(root).locator('button:visible, [role="button"]:visible')
    await expect(buttons.first()).toBeVisible()
    return buttons.evaluateAll(
        (els, smallest) =>
            els.flatMap(el => {
                // Playwright finds the buttons in an earlier step, and one that left the page since then has no size
                if (!el.isConnected) return []
                const { width, height } = el.getBoundingClientRect()
                if (width >= smallest && height >= smallest) return []
                const name =
                    el.getAttribute('data-testid') ??
                    el.getAttribute('aria-label') ??
                    el.textContent
                return [`${name} ${Math.round(width)}x${Math.round(height)}`]
            }),
        SMALLEST
    )
}

async function newForm(page: Page): Promise<string> {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Targets ${Date.now()}`)
    const [first] = await pageKeys(page)
    return first
}

const EDITOR = '[data-testid="form-editor"]'

async function closeSheet(page: Page) {
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    // Not only its content: the sheet and its Close stay in the page while it slides out
    await expect(page.getByTestId('form-panel-sheet')).toHaveCount(0)
}

test('the public page', async ({ page, browser }) => {
    const first = await newForm(page)
    await addField(page, first, 'file', 'CV')
    await addField(page, first, 'date', 'Start')
    await addField(page, first, 'number', 'Seats')
    await addField(page, first, 'checklist', 'Tasks')
    await addField(page, first, 'table', 'Parts')
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    await saveForm(page)
    const visitor = await visitAnonymously(browser, await publishDraft(page), PHONE, {
        hasTouch: true,
        isMobile: true,
    })

    await pickFile(visitor, RESUME)
    await visitor.getByTestId('form-input-tasks-new').fill('Pack')
    await visitor.getByTestId('form-input-tasks-new').press('Enter')
    await visitor.getByTestId('form-table-parts-add').click()
    expect(await smallButtons(visitor, 'body')).toEqual([])

    // The second page has Back and Send
    await visitor.getByTestId('form-wizard-next').click()
    await expect(visitor.getByTestId('form-wizard-back')).toBeVisible()
    expect(await smallButtons(visitor, 'body')).toEqual([])
})

test('the fields of the builder', async ({ page }) => {
    const first = await newForm(page)
    await addField(page, first, 'select', 'Severity')
    await addField(page, first, 'table', 'Parts')
    await addColumn(page, 'computed', 'Total')
    await addField(page, first, 'computed', 'Sum')
    await pick(page, 'form-formula-root-part', 'add')
    await saveForm(page)
    await page.setViewportSize(PHONE)

    // The panel of each field is a sheet on a phone. That of the last field is open now
    // Wait for the sheet: right after the change of the size the column of the computer is still there
    await expect(page.getByTestId('form-panel')).toHaveCount(0)
    await expect(page.getByTestId('form-panel-sheet')).toBeVisible()
    await expect(page.getByTestId('form-properties')).toBeVisible()
    expect(await smallButtons(page, '[data-testid="form-properties"]')).toEqual([])
    await closeSheet(page)
    expect(await smallButtons(page, EDITOR)).toEqual([])

    for (const [key, label] of [
        ['severity', 'Severity'],
        ['parts', 'Parts'],
        ['sum', 'Sum'],
    ]) {
        await select(page, key, label)
        expect(await smallButtons(page, '[data-testid="form-properties"]')).toEqual([])
        await closeSheet(page)
    }

    await page.getByTestId(`form-add-field-${first}`).click()
    await expect(page.getByTestId('form-kind-text')).toBeVisible()
    expect(await smallButtons(page, '[role="dialog"]')).toEqual([])
})

test('the rules and the publish tab of the builder', async ({ page }) => {
    const first = await newForm(page)
    await addField(page, first, 'toggle', 'Private')
    await addField(page, first, 'text', 'Note')
    await saveForm(page)
    await publishDraft(page)
    await page.setViewportSize(PHONE)
    expect(await smallButtons(page, EDITOR)).toEqual([])

    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'private')
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'note')
    await pick(page, 'form-action-kind-0-0', 'set_value')
    expect(await smallButtons(page, EDITOR)).toEqual([])
})
