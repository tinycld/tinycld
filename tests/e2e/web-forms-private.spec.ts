/**
 * What the public page of a form keeps to itself: values and files that the visitor no longer sees, and the session of
 * a signed-in browser.
 */
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'
import {
    pickFile,
    publishDraft,
    RESUME,
    submissionsNamed,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'
import {
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
} from './web-forms-helpers'

async function newForm(page: Page): Promise<string> {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Hidden ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    return first
}

async function setDefault(page: Page, value: string) {
    await properties(page).getByTestId('form-default-mode').click()
    await page.getByTestId('form-default-literal').click()
    await page.getByTestId('form-default-value').fill(value)
}

/** A computed field that multiplies two number fields. */
async function addProduct(
    page: Page,
    pageKey: string,
    label: string,
    [left, right]: [string, string]
) {
    await addField(page, pageKey, 'computed', label)
    await pick(page, 'form-formula-root-part', 'mul')
    await pick(page, 'form-formula-0-part', 'field')
    await pick(page, 'form-formula-0-field', left)
    await pick(page, 'form-formula-1-part', 'field')
    await pick(page, 'form-formula-1-field', right)
}

/** A rule that is on while a toggle is on, with no action yet. */
async function addToggleRule(page: Page, toggle: string) {
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', toggle)
}

async function addAction(page: Page, index: number, target: string, kind: string) {
    await page.getByTestId('form-action-add-0').click()
    await pick(page, `form-action-target-0-${index}`, target)
    await pick(page, `form-action-kind-0-${index}`, kind)
}

async function visit(page: Page, browser: Browser) {
    await saveForm(page)
    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const uploads: string[] = []
    visitor.on('request', request => {
        if (request.url().includes('/files/')) uploads.push(request.url())
    })
    const input = (key: string) => visitor.getByTestId(`form-input-${key}`)
    /** Sends the form and gives the body that went out. */
    const send = async () => {
        const submit = visitor.waitForRequest(request => request.url().endsWith('/submit'))
        await visitor.getByTestId('form-wizard-next').click()
        const body = (await submit).postDataJSON()
        await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
        return body
    }
    return { visitor, input, send, uploads }
}

test('a field that a rule hides sends no value and uploads no file', async ({
    page,
    browser,
    server,
}) => {
    const first = await newForm(page)
    await addField(page, first, 'toggle', 'Private')
    await addField(page, first, 'text', 'Secret')
    await addField(page, first, 'file', 'CV')
    await addField(page, first, 'text', 'Code')
    await setDefault(page, 'from owner')
    await addField(page, first, 'number', 'Extra')
    await addProduct(page, first, 'Total', ['extra', 'extra'])
    await addToggleRule(page, 'private')
    for (const [index, target] of ['secret', 'cv', 'code', 'extra'].entries()) {
        await addAction(page, index, target, 'hide')
    }
    const { visitor, input, send, uploads } = await visit(page, browser)

    const name = `Hidden visitor ${Date.now()}`
    await input('name').fill(name)
    await input('secret').fill('typed, then hidden')
    await input('code').fill('typed over the default')
    await input('extra').fill('3')
    await pickFile(visitor, RESUME)
    await expect(input('total')).toHaveText('9')
    await visitor.getByRole('switch', { name: 'Private' }).click()
    await expect(input('secret')).toHaveCount(0)
    // What the visitor sees is what the server stores
    await expect(input('total')).toHaveText('0')

    const body = await send()
    expect(body.files).toEqual({})
    expect(uploads).toEqual([])
    const [row] = await submissionsNamed(server, name)
    for (const answers of [body.answers, row?.answers]) {
        for (const key of ['secret', 'cv', 'code', 'extra']) {
            expect(answers).not.toHaveProperty(key)
        }
    }
    expect(row?.answers).toMatchObject({ private: true, total: 0 })
    expect(row?.files).toEqual([])
    expect(visitorErrors(visitor)).toEqual([])
})

test('a field with Hidden on sends the value of the owner, never that of the visitor', async ({
    page,
    browser,
    server,
}) => {
    const first = await newForm(page)
    await addField(page, first, 'toggle', 'Reveal')
    await addField(page, first, 'number', 'Qty')
    await addField(page, first, 'number', 'Rate')
    await setDefault(page, '20')
    await propControl(page, 'hidden').click()
    await addField(page, first, 'text', 'Note')
    await propControl(page, 'hidden').click()
    await addField(page, first, 'text', 'Mark')
    await propControl(page, 'hidden').click()
    await addProduct(page, first, 'Total', ['qty', 'rate'])
    await addToggleRule(page, 'reveal')
    await addAction(page, 0, 'note', 'show')
    await addAction(page, 1, 'mark', 'set_value')
    await page.getByTestId('form-action-value-0-1').fill('escalated')
    const { visitor, input, send } = await visit(page, browser)

    const name = `Hidden owner ${Date.now()}`
    await input('name').fill(name)
    await input('qty').fill('7')
    await expect(input('total')).toHaveText('140')
    const reveal = visitor.getByRole('switch', { name: 'Reveal' })
    await reveal.click()
    await input('note').fill('typed, then hidden')
    await reveal.click()
    await expect(input('note')).toHaveCount(0)

    const body = await send()
    const [row] = await submissionsNamed(server, name)
    for (const answers of [body.answers, row?.answers]) {
        expect(answers).toMatchObject({ qty: 7, rate: 20, mark: 'escalated' })
        expect(JSON.stringify(answers)).not.toContain('typed')
    }
    expect(row?.answers).toMatchObject({ total: 140 })
    expect(visitorErrors(visitor)).toEqual([])
})
