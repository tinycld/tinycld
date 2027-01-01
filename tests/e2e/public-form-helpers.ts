// The public page of a form: an owner publishes a form, and a visitor with no account fills it.
import { type Browser, expect, type Locator, type Page } from '@playwright/test'
import { nextAddress } from './harness/accounts'
import type { TestServer } from './harness/test'
import { login, TEST_USER_EMAIL } from './helpers'
import {
    addField,
    answerPrompt,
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
    /** For a select: many choices. */
    multiple?: boolean
    /** For a date: with a time of day. */
    time?: boolean
    /** For a table: the label of each text column that is added. */
    columns?: string[]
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
    if (field.multiple) await propControl(page, 'multiple').click()
    if (field.time) await propControl(page, 'time').click()
    for (const column of field.columns ?? []) {
        await properties(page).getByTestId('form-column-add').click()
        await page.getByTestId('form-column-kind-text').click()
        await answerPrompt(page, 'Name the text column', column)
    }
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

/**
 * A new context for a page of another website at `site`, which the spec answers with `page.route`. Chromium takes such a
 * page for one of the public network, and blocks its frame of the server, which is on this machine: a visitor's server
 * is public too, so the permission takes away only that rule of the test.
 */
export async function otherSite(browser: Browser, site: string): Promise<Page> {
    const context = await browser.newContext()
    await context.grantPermissions(['local-network-access'], { origin: new URL(site).origin })
    return context.newPage()
}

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
    // full load: the first load of a public page, in a context of nobody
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

interface PublicForm {
    stamp: string
    minDelayMs: number
    definition: {
        fields: { key: string; label: string; columns?: { key: string; label: string }[] }[]
    }
}

/**
 * Submits to the public route of the form at `url`, as its page does, for answers that are too many or too long to type.
 * `answersOf` gets the form, for the keys of its fields.
 */
export async function postSubmissions(
    url: string,
    count: number,
    answersOf: (form: PublicForm['definition'], index: number) => Record<string, unknown>,
    /** The address of all of them. By default each is a visitor of its own, as the limits of one network count them. */
    address?: string
): Promise<void> {
    const { origin, pathname } = new URL(url)
    const route = `${origin}/api/core/forms/public/${pathname.split('/').at(-1)}`
    const form: PublicForm = await (await fetch(route)).json()
    // The server refuses a submit that comes faster than a person can fill the form
    await new Promise(resolve => setTimeout(resolve, form.minDelayMs + 500))
    for (let index = 0; index < count; index++) {
        // raw write: too many or too long submissions for the fields of the public page
        const response = await fetch(`${route}/submit`, {
            method: 'POST',
            headers: {
                Origin: origin,
                'Content-Type': 'application/json',
                'X-Forwarded-For': address ?? nextAddress(),
            },
            body: JSON.stringify({
                answers: answersOf(form.definition, index),
                files: {},
                clientId: `spec-${Date.now()}-${index}`,
                stamp: form.stamp,
                website: '',
            }),
        })
        if (!response.ok) throw new Error(`submit ${response.status}: ${await response.text()}`)
    }
}

/** The protocol of the sync socket. The server refuses another one, and names the ones that it takes. */
const SYNC_PROTOCOL = 9

type Row = Record<string, unknown> & { id: string }

/**
 * The rows of a collection, as the seeded owner reads them on the sync socket: the whole answers of each, with no sign-in
 * of a browser. `@ferrobase/client` does not load in the Node of Playwright.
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
