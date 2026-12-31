/**
 * An owner removes a field while a visitor has the page open. The visitor learns it, and no answer is lost in silence.
 */
import { expect, test } from './harness/test'
import {
    buildAndPublish,
    CONFIRMATION,
    pickFile,
    RESUME,
    sendAndWait,
    submissionsNamed,
    visitAnonymously,
} from './public-form-helpers'
import { canvas, properties, saveForm, select } from './web-forms-helpers'

const CHANGED = 'This form changed while you filled it in. Check your answers and send it again.'

for (const removed of [
    { key: 'extra', label: 'Extra' },
    { key: 'cv', label: 'CV' },
]) {
    test(`an answer for the removed field ${removed.label} is told, and the others stay`, async ({
        page,
        browser,
        server,
    }) => {
        const url = await buildAndPublish(page, 'Changed', {
            fields: [{ kind: 'text', label: 'Extra' }],
        })
        const visitor = await visitAnonymously(browser, url)
        const name = `${removed.label} ${Date.now()}`
        await visitor.getByLabel('Name', { exact: true }).fill(name)
        if (removed.key === 'cv') await pickFile(visitor, RESUME)
        else await visitor.getByLabel('Extra', { exact: true }).fill('kept by the visitor')

        await page.getByTestId('form-tab-fields').click()
        await select(page, removed.key, removed.label)
        await properties(page).getByTestId('form-prop-delete').click()
        await page.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(canvas(page).getByTestId(`form-field-${removed.key}`)).toHaveCount(0)
        await saveForm(page)

        await visitor.getByTestId('form-wizard-next').click()
        await expect(visitor.getByText(CHANGED, { exact: true })).toBeVisible()
        // The page read the form again
        await expect(visitor.getByLabel(removed.label, { exact: true })).toHaveCount(0)
        await expect(visitor.getByLabel('Name', { exact: true })).toHaveValue(name)

        await sendAndWait(visitor)
        await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
        const rows = await submissionsNamed(server, name)
        expect(rows.map(row => row.files)).toEqual([[]])
        expect(rows[0].answers).not.toHaveProperty(removed.key)
    })
}
