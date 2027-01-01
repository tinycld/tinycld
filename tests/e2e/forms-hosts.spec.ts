// Settings → Forms with the hosts of a package: `formsstub` has the hosts Widget and Order, and its page is `/a/formsstub`.
import type { Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { createOrder, openOrder, startOrder, uniqueRecord } from './forms-helpers'
import { expect, test } from './harness/test'
import { login, navigateToPackage, openSettingsItem } from './helpers'
import {
    addField,
    canvas,
    createForm,
    formIdOf,
    formRow,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
    select,
} from './web-forms-helpers'

const WIDGET = 'formsstub:widget'
const ORDER = 'formsstub:order'

async function newWidget(page: Page, form: string) {
    await navigateToPackage(page, 'formsstub')
    await page.getByTestId('formsstub-widget-new').click()
    await page.getByRole('radio', { name: form, exact: true }).click()
}

async function createWidget(page: Page, name: string) {
    await page.getByTestId('form-input-name').fill(name)
    await page.getByTestId('formsstub-widget-create').click()
    await expect(page.getByTestId('formsstub-widget-list')).toContainText(name)
}

/** A form of the host Widget with one field of its own. */
async function buildWidgetForm(page: Page, name: string) {
    await openFormsSettings(page, WIDGET)
    await createForm(page, name)
    const [firstPage = ''] = await pageKeys(page)
    for (const builtin of ['name', 'notes', 'due'])
        await expect(canvas(page).getByTestId(`form-field-${builtin}`)).toBeVisible()
    await addField(page, firstPage, 'text', 'Colour')
    await saveForm(page)
    await page.getByTestId('form-back').click()
    await expect(formRow(page, name)).toBeVisible()
}

test('builds a form for a host of a package, and a record uses it', async ({ page }) => {
    const form = uniqueRecord('Painted')
    await login(page)
    await buildWidgetForm(page, form)

    await newWidget(page, form)
    await page.getByTestId('form-input-colour').fill('Green')
    await createWidget(page, uniqueRecord('Widget'))
})

// The default form of the host Order changes, and other specs use it: this test has a server of its own
test('a saved record shows each page as a section, with no steps', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: url })
    await openFormsSettings(page, ORDER)
    await page.getByTestId(`forms-open-${await formIdOf(page, 'Order')}`).click()
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, secondPage = ''] = await pageKeys(page)
    await addField(page, secondPage, 'text', 'Finish')
    await saveForm(page)

    const name = uniqueRecord('Order')
    await navigateToPackage(page, 'formsstub')
    await startOrder(page, name)
    await page.getByTestId('form-input-finish').fill('Matt')
    await createOrder(page)
    await openOrder(page, name)
    await expect(page.getByTestId('form-input-finish')).toHaveValue('Matt')
    await expect(page.getByTestId('form-wizard-next')).toHaveCount(0)
})

test('a built-in that the record requires cannot be hidden, by its switch or by a rule', async ({
    page,
}) => {
    await login(page)
    await openFormsSettings(page, WIDGET)
    await createForm(page, uniqueRecord('Locked'))

    await select(page, 'name', 'Name')
    await expect(propControl(page, 'hidden')).toBeDisabled()
    await expect(properties(page)).toContainText('Required by the record')
    await select(page, 'notes', 'Notes')
    await expect(propControl(page, 'hidden')).toBeEnabled()

    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-action-add-0').click()
    const hide = page.getByTestId('form-action-kind-0-0-hide')
    await pick(page, 'form-action-target-0-0', 'name')
    await page.getByTestId('form-action-kind-0-0').click()
    await expect(page.getByTestId('form-action-kind-0-0-show')).toBeVisible()
    await expect(hide).toHaveCount(0)
    await page.keyboard.press('Escape')

    await pick(page, 'form-action-target-0-0', 'notes')
    await page.getByTestId('form-action-kind-0-0').click()
    await expect(hide).toBeVisible()
})

test('a form that a record uses cannot be deleted', async ({ page }) => {
    const form = uniqueRecord('Held')
    await login(page)
    await buildWidgetForm(page, form)
    await newWidget(page, form)
    await createWidget(page, uniqueRecord('Widget'))

    await openFormsSettings(page, WIDGET)
    const id = await formIdOf(page, form)
    await page.getByTestId(`forms-menu-${id}`).click()
    await page.getByTestId(`forms-delete-${id}`).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByTestId('toast-card')).toContainText(
        'This form is in use. Archive it instead.'
    )
    await expect(formRow(page, form)).toBeVisible()
})

/** The value without the field `key` in each definition of a form that it holds. */
function withoutBuiltin(value: unknown, key: string): unknown {
    if (Array.isArray(value)) return value.map(item => withoutBuiltin(item, key))
    if (value === null || typeof value !== 'object') return value
    const isTheBuiltin = (item: unknown) =>
        typeof item === 'object' &&
        item !== null &&
        'kind' in item &&
        item.kind === 'builtin' &&
        'key' in item &&
        item.key === key
    return Object.fromEntries(
        Object.entries(value).map(([name, inner]) => {
            const kept =
                name === 'fields' && Array.isArray(inner)
                    ? inner.filter(item => !isTheBuiltin(item))
                    : inner
            return [name, withoutBuiltin(kept, key)]
        })
    )
}

// The server refuses a stored form that lacks a built-in, and a test cannot add a built-in to a built package. So the
// page gets each form as one that was stored before the package had `notes`.
test('a new built-in of the package shows in a stored form', async ({ page }) => {
    let changed = 0
    await changeAnswers(page, {
        refuse: () => undefined,
        change: answer => {
            const older = withoutBuiltin(answer, 'notes') as typeof answer
            if (JSON.stringify(older) !== JSON.stringify(answer)) changed += 1
            return older
        },
    })
    await login(page)
    await openFormsSettings(page, WIDGET)
    await createForm(page, uniqueRecord('Older'))
    await expect(canvas(page).getByTestId('form-field-notes')).toContainText('Notes')

    await navigateToPackage(page, 'formsstub')
    await page.getByTestId('formsstub-widget-new').click()
    await expect(page.getByTestId('form-input-notes')).toBeVisible()
    // Else the server gave the field, and the test says nothing
    expect(changed).toBeGreaterThan(0)
})

test('a change of the host puts the focus on its heading', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Forms')
    const heading = page.getByTestId('forms-host-heading')
    await expect(heading).toHaveText('Record types')

    await page.getByTestId(`forms-host-${WIDGET}`).click()
    await expect(heading).toHaveText('Widget')
    await expect(heading).toBeFocused()
    await expect(page.getByTestId('forms-new')).toBeVisible()

    await page.goBack()
    await expect(heading).toHaveText('Record types')
    await expect(heading).toBeFocused()
})

test('a record type whose file does not come says so, and loads at the next try', async ({
    page,
}) => {
    const form = uniqueRecord('Unreached')
    await login(page)
    await openFormsSettings(page, WIDGET)
    await createForm(page, form)
    await expect(page.getByTestId('form-editor')).toBeVisible()

    let isBlocked = true
    // The file with the hosts of the package, which the name of the build does not tell
    await page.route('**/*.js', async route => {
        const response = await route.fetch()
        if (isBlocked && (await response.text()).includes('formsstub:order')) await route.abort()
        else await route.fulfill({ response })
    })
    await page.reload()
    await expect(page.getByTestId('forms-hosts-failed')).toBeVisible()
    await expect(page.getByTestId('form-not-found')).toHaveCount(0)

    isBlocked = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(page.getByTestId('form-editor')).toBeVisible()
})

// The choice is one for the whole server, so this test has a server of its own
test('the hosts of an app that is off are not in the list', async ({ page, startSecondServer }) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/a/settings/apps` })
    const app = page.getByRole('checkbox', { name: 'Forms Stub', exact: true })
    await app.click()
    await expect(app).not.toBeChecked()

    await openSettingsItem(page, 'Forms')
    // With the host of core only, its forms show at once
    await expect(page.getByTestId('forms-new')).toBeVisible()
    await expect(page.getByTestId('forms-host-heading')).toHaveCount(0)
})
