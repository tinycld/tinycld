// The public page of a form: an owner publishes a form, and a visitor with no account fills it.
import { type Browser, expect, type Locator, type Page } from '@playwright/test'
import type { TestServer } from './harness/test'
import { login, TEST_USER_EMAIL } from './helpers'
import {
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    propControl,
    properties,
    saveForm,
    watchErrors,
} from './web-forms-helpers'

export const CONFIRMATION = 'Thank you. We received your submission.'

/** A field that a spec adds after the two of each form, "Name" (required) and "CV" (a file). */
export interface ExtraField {
    kind: string
    label: string
    required?: boolean
    /** The value of the width control: `quarter`, `auto`, … */
    width?: string
    narrowWidth?: string
    /** For a number: the lowest value. */
    min?: string
    /** For a select: the label and the value of each option. */
    options?: [string, string][]
}

export interface PublishOptions {
    fields?: ExtraField[]
    domains?: string
    pow?: boolean
    cvMaxSizeMb?: number
}

export const ROLE: ExtraField = {
    kind: 'select',
    label: 'Role',
    options: [
        ['Developer', 'dev'],
        ['Designer', 'design'],
    ],
}

async function setOptions(page: Page, options: [string, string][]) {
    for (const [index, [label, value]] of options.entries()) {
        if (index > 0) await properties(page).getByTestId('form-option-add').click()
        await propControl(page, `options.${index}.label`).fill(label)
        await propControl(page, `options.${index}.value`).fill(value)
    }
}

async function addExtraField(page: Page, pageKey: string, field: ExtraField) {
    await addField(page, pageKey, field.kind, field.label)
    if (field.options) await setOptions(page, field.options)
    if (field.required) await propControl(page, 'required').click()
    if (field.min) await propControl(page, 'min').fill(field.min)
    if (field.width) await propControl(page, `width-${field.width}`).click()
    if (field.narrowWidth) await propControl(page, `narrowWidth-${field.narrowWidth}`).click()
}

/** Saves the Publish tab, and waits for the answer of the server: the button says "Saving…" until then. */
export async function savePublication(page: Page): Promise<void> {
    const save = page.getByTestId('web-form-save')
    await save.click()
    await expect(save).toBeDisabled()
    await expect(save).toContainText('Save')
}

/** The address of the public page, from the embed code of the Publish tab. */
export async function embeddedUrl(page: Page): Promise<string> {
    const code = page.getByTestId('web-form-embed-code')
    await expect(code).toContainText('/p/forms/')
    const text = (await code.textContent()) ?? ''
    const url = /src="([^"]+\/p\/forms\/[^"]+)"/.exec(text)?.[1]
    if (!url) throw new Error(`no URL in embed code: ${text}`)
    return url
}

/** Builds and publishes a form in a session already signed in; gives the address of its public page. */
export async function publishForm(
    page: Page,
    name: string,
    options: PublishOptions = {}
): Promise<string> {
    await openFormsSettings(page)
    await createForm(page, `${name} ${Date.now()}`)
    const [pageKey] = await pageKeys(page)
    await addExtraField(page, pageKey, { kind: 'text', label: 'Name', required: true })
    await addField(page, pageKey, 'file', 'CV')
    if (options.cvMaxSizeMb) {
        await propControl(page, 'maxSizeMb').fill(String(options.cvMaxSizeMb))
    }
    for (const field of options.fields ?? []) await addExtraField(page, pageKey, field)
    await saveForm(page)
    return publishDraft(page, options)
}

/** Publishes the saved form of the editor that is open; gives the address of its public page. */
export async function publishDraft(page: Page, options: PublishOptions = {}): Promise<string> {
    await page.getByTestId('form-tab-publish').click()
    await page.getByTestId('web-form-enabled').click()
    if (options.domains) await page.getByTestId('web-form-domains').fill(options.domains)
    if (options.pow) await page.getByTestId('web-form-pow').click()
    await savePublication(page)
    return embeddedUrl(page)
}

export async function buildAndPublish(
    page: Page,
    name: string,
    options: PublishOptions = {}
): Promise<string> {
    await login(page)
    return publishForm(page, name, options)
}

const errorsOfVisitors = new WeakMap<Page, string[]>()

/** The errors of the console of a visitor, from its first load. */
export const visitorErrors = (visitor: Page): string[] => errorsOfVisitors.get(visitor) ?? []

/** A browser with no session at the address of a form. */
export async function visitAnonymously(
    browser: Browser,
    url: string,
    viewport?: { width: number; height: number },
    touch?: { hasTouch: boolean; isMobile: boolean }
): Promise<Page> {
    const context = await browser.newContext({ ...(viewport ? { viewport } : {}), ...touch })
    const page = await context.newPage()
    errorsOfVisitors.set(page, watchErrors(page))
    // The one legitimate goto: the first load of a new, anonymous context.
    await page.goto(url)
    return page
}

export const RESUME = {
    name: 'resume.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
}

export async function pickFile(
    visitor: Page,
    file: typeof RESUME,
    pick: Locator = visitor.locator('[data-testid$="-pick"]')
): Promise<void> {
    const chooser = visitor.waitForEvent('filechooser')
    await pick.click()
    await (await chooser).setFiles(file)
    await expect(visitor.getByText(file.name, { exact: true })).toBeVisible()
}

/** Presses Tab until `target` has the focus, as a person with no mouse does. */
export async function tabTo(page: Page, target: Locator): Promise<void> {
    await expect(async () => {
        await page.keyboard.press('Tab')
        await expect(target).toBeFocused({ timeout: 100 })
    }).toPass({ intervals: [0] })
}

/**
 * Sends the form and waits for the answer of the server. The page reads the form, waits its minimum fill time, uploads
 * and submits: on a busy machine that is more than the time of one assertion.
 */
export async function sendAndWait(visitor: Page): Promise<void> {
    const answer = answerOfSubmit(visitor)
    await visitor.getByTestId('form-wizard-next').click()
    await answer
}

/** The answer to the submit of the next Send. Make it before the Send. */
export const answerOfSubmit = (visitor: Page) =>
    visitor.waitForResponse(response => response.url().endsWith('/submit'))

/** The end of the next submit that gets no answer. Make it before the Send. */
export const failureOfSubmit = (visitor: Page) =>
    visitor.waitForEvent('requestfailed', request => request.url().endsWith('/submit'))

export async function fillForm(visitor: Page, name: string): Promise<void> {
    await visitor.getByLabel('Name', { exact: true }).fill(name)
    await pickFile(visitor, RESUME)
}

export async function fillAndSend(visitor: Page, name: string): Promise<void> {
    await fillForm(visitor, name)
    await sendAndWait(visitor)
}

/** The protocol of the sync socket. The server refuses another one, and names the ones that it takes. */
const SYNC_PROTOCOL = 8

type Row = Record<string, unknown> & { id: string }

/**
 * The rows of a collection, as the seeded owner reads them on the sync socket. No screen shows submissions until the
 * Submissions tab, and `@ferrobase/client` does not load in the Node of Playwright.
 */
async function rowsOf(server: TestServer, collection: string): Promise<Row[]> {
    const { token } = await server.signInAs(TEST_USER_EMAIL)
    const socket = new WebSocket(`${server.url.replace(/^http/, 'ws')}/ws`)
    try {
        return await new Promise<Row[]>((resolve, reject) => {
            socket.addEventListener('open', () => {
                const hello = { t: 'hello', protocol: SYNC_PROTOCOL, token }
                const script = { schemaVersion: null, build: null, platform: null }
                socket.send(JSON.stringify({ ...hello, ...script }))
            })
            socket.addEventListener('message', event => {
                const frame = JSON.parse(String(event.data))
                if (frame.t === 'ready') {
                    const sub = { t: 'sub', id: 'rows', collection, where: null }
                    socket.send(JSON.stringify(sub))
                }
                if (frame.t === 'snapshot') resolve(frame.rows)
                if (frame.t === 'error') reject(new Error(`${frame.code}: ${frame.message}`))
            })
            socket.addEventListener('close', () => reject(new Error('the socket closed')))
            socket.addEventListener('error', () => reject(new Error('the socket failed')))
        })
    } finally {
        socket.close()
    }
}

export interface Submission {
    answers: Record<string, unknown>
    /** The names of the stored files. */
    files: string[]
}

export async function submissionsNamed(server: TestServer, name: string): Promise<Submission[]> {
    const rows = await rowsOf(server, 'core/form_submissions')
    const files = await rowsOf(server, 'core/form_submission_files')
    return rows
        .map(row => ({
            answers: row.answers as Record<string, unknown>,
            files: files.filter(file => file.submission === row.id).map(file => String(file.name)),
        }))
        .filter(row => row.answers.name === name)
}
