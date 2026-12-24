// A save of the form builder whose answer is late or is a refusal. The specs hold the write of the page.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login } from './helpers'
import {
    addField,
    canvas,
    createForm,
    openFormsSettings,
    pageKeys,
    propControl,
    select,
    watchErrors,
} from './web-forms-helpers'

let errors: string[]

test.beforeEach(({ page }) => {
    errors = watchErrors(page)
})

test.afterEach(() => expect(errors).toEqual([]))

const notices = (page: Page) => page.getByTestId('toast-card')

/** A new form with one text field that is not saved, in a page whose writes can be held. */
async function dirtyForm(page: Page) {
    const writes = await holdWrites(page)
    await login(page)
    await openFormsSettings(page)
    const name = `Late ${test.info().workerIndex}-${Date.now()}`
    await createForm(page, name)
    const [firstPage] = await pageKeys(page)
    await addField(page, firstPage, 'text', 'Draft note')
    writes.start()
    return { writes, name }
}

async function saveAndLeave(page: Page) {
    await page.getByTestId('form-save').click()
    await page.getByTestId('form-back').click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(page.getByTestId('forms-new')).toBeVisible()
}

const REFUSALS = [
    { code: 'rejected', field: 'definition.fields.0.label', text: 'text of the server' },
    { code: 'conflict', field: undefined, text: 'text of the server' },
    { code: 'offline', field: undefined, text: 'The server could not be reached.' },
]

for (const refusal of REFUSALS) {
    test(`says that a form that the user left was not saved (${refusal.code})`, async ({
        page,
    }) => {
        const { writes } = await dirtyForm(page)
        await saveAndLeave(page)
        await writes.refuse({ code: refusal.code, field: refusal.field })
        await expect(notices(page)).toContainText('Something went wrong in the form you left')
        await expect(notices(page)).toContainText(refusal.text)
        await expect(page.getByTestId('toast-variant-error')).toHaveCount(1)
    })
}

test('shows a refused save on its field, with no message outside the form', async ({ page }) => {
    const { writes } = await dirtyForm(page)
    await page.getByTestId('form-save').click()
    await writes.refuse({ code: 'rejected', field: 'definition.fields.0.label' })
    await expect(page.getByTestId('form-errors')).toContainText('Draft note')
    await expect(page.getByTestId('form-errors')).toContainText('text of the server')
    await expect(page.getByTestId('form-save')).toBeEnabled()
    await expect(notices(page)).toHaveCount(0)
})

test('shows a refused save in the card of its rule', async ({ page }) => {
    const { writes } = await dirtyForm(page)
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await page.getByRole('textbox', { name: 'Condition value' }).fill('a')
    await page.getByTestId('form-action-add-0').click()
    await page.getByTestId('form-save').click()
    await writes.refuse({ code: 'rejected', field: 'definition.rules.0.actions.0.field' })
    await expect(page.getByTestId('form-rule-error-0')).toHaveText('text of the server')
    await expect(page.getByTestId('form-errors')).toContainText('text of the server')

    // A later refusal, at another part of the same rule
    await page.getByTestId('form-save').click()
    await writes.refuse({
        code: 'rejected',
        field: 'definition.rules.0.match',
        message: 'another text',
    })
    await expect(page.getByTestId('form-rule-error-0')).toHaveText('another text')
    await expect(page.getByTestId('form-errors')).toContainText('another text')
})

test('keeps the edits that are made while a save runs', async ({ page }) => {
    const { writes, name } = await dirtyForm(page)
    const save = page.getByTestId('form-save')
    await save.click()
    await writes.arrived()
    await select(page, 'draft_note', 'Draft note')
    await propControl(page, 'label').first().fill('Typed during the save')
    await writes.accept()

    // The save is done and the later edit is not saved: the guard holds it
    await expect(save).toContainText('Save')
    await expect(save).toBeEnabled()
    await expect(canvas(page).getByText('Typed during the save', { exact: true })).toBeVisible()
    await expect(page.getByTestId('form-changed-elsewhere')).toHaveCount(0)
    await page.getByTestId('form-back').click()
    await expect(page.getByText('Discard changes?', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()

    // The next save sends it
    await save.click()
    await writes.accept()
    // "Saving…" is disabled too, and the guard still holds the edit then
    await expect(save).toContainText('Save')
    await expect(save).toBeDisabled()
    await page.getByTestId('form-back').click()
    await page.locator('[data-testid^="forms-open-"]').filter({ hasText: name }).click()
    await expect(canvas(page).getByText('Typed during the save', { exact: true })).toBeVisible()
})

test('keeps the error of an edit that is made while a save runs', async ({ page }) => {
    const { writes } = await dirtyForm(page)
    await page.getByTestId('form-save').click()
    await writes.arrived()
    await select(page, 'draft_note', 'Draft note')
    const label = propControl(page, 'label').first()
    await label.fill('')
    await label.blur()
    await expect(page.getByTestId('form-errors')).toBeVisible()
    await writes.accept()
    await expect(page.getByTestId('form-save')).toBeEnabled()
    await expect(page.getByTestId('form-errors')).toBeVisible()
})

test('a placeholder that the user cleared stays empty', async ({ page }) => {
    const { writes } = await dirtyForm(page)
    const saveForm = async () => {
        await page.getByTestId('form-save').click()
        await writes.accept()
        await expect(page.getByTestId('form-save')).toContainText('Save')
        await expect(page.getByTestId('form-save')).toBeDisabled()
    }
    await select(page, 'draft_note', 'Draft note')
    const placeholder = propControl(page, 'placeholder')
    await placeholder.fill('Old hint')
    await saveForm()
    // The panel must take the stored hint as its first value
    await page.reload()
    await select(page, 'draft_note', 'Draft note')
    await expect(placeholder).toHaveValue('Old hint')

    await placeholder.fill('')
    await saveForm()
    await expect(placeholder).toHaveValue('')
    await propControl(page, 'label').first().fill('Final note')
    await saveForm()
    await page.reload()
    await select(page, 'draft_note', 'Final note')
    await expect(placeholder).toHaveValue('')
})

test('is clean after a save during which nothing changes', async ({ page }) => {
    const { writes } = await dirtyForm(page)
    await page.getByTestId('form-save').click()
    await writes.accept()
    await expect(page.getByTestId('form-save')).toContainText('Save')
    await expect(page.getByTestId('form-save')).toBeDisabled()
    await expect(page.getByTestId('form-changed-elsewhere')).toHaveCount(0)
    await page.getByTestId('form-back').click()
    await expect(page.getByTestId('forms-new')).toBeVisible()
    await expect(page.getByText('Discard changes?', { exact: true })).toHaveCount(0)
})
