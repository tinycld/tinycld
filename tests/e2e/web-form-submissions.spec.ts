/** The Submissions tab of a web form: what an admin reads, gets and deletes, and who does not see it. */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, loginAs, PHONE } from './helpers'
import {
    buildAndPublish,
    CONFIRMATION,
    type ExtraField,
    fillAndSend,
    postSubmissions,
    RESUME,
    visitAnonymously,
} from './public-form-helpers'
import { addField, pageKeys, saveForm } from './web-forms-helpers'

const unique = (name: string) => `${name} ${Date.now()}`

/** A visitor sends the form at `url`, with the name and the file. */
async function send(browser: Browser, url: string, name: string) {
    const visitor = await visitAnonymously(browser, url)
    await fillAndSend(visitor, name)
    await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
    await visitor.context().close()
}

const rows = (page: Page) => page.getByTestId('submission-row')
const rowOf = (page: Page, name: string | RegExp) => rows(page).filter({ hasText: name })
const detail = (page: Page) => page.getByTestId('web-form-submission-detail')

const downloadButton = (page: Page) =>
    detail(page).getByRole('button', { name: `Download ${RESUME.name}` })

const openTab = (page: Page) => page.getByTestId('form-tab-submissions').click()

test('an admin reads the answers and downloads the file', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Read')
    const name = unique('Reader')
    await send(browser, url, name)
    await openTab(page)

    await rowOf(page, name).click()
    await expect(detail(page).getByText(name, { exact: true })).toBeVisible()
    await expect(detail(page).getByText(RESUME.name, { exact: true })).toBeVisible()

    const address = page.url()
    const started = page.waitForEvent('download')
    await downloadButton(page).click()
    const download = await started
    expect(download.suggestedFilename()).toBe(RESUME.name)
    expect(await readFile(await download.path())).toEqual(RESUME.buffer)
    // The file of a visitor never takes the place of the app
    expect(page.url()).toBe(address)
})

test('a new submission shows with no reload', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Live')
    await openTab(page)
    await expect(page.getByText('No submissions yet.')).toBeVisible()

    const first = unique('First')
    await send(browser, url, first)
    await expect(rows(page)).toHaveText([new RegExp(first)])

    const second = unique('Second')
    await send(browser, url, second)
    await expect(rows(page)).toHaveText([new RegExp(second), new RegExp(first)])
})

test('an admin deletes a submission, and its file is gone', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Delete')
    const kept = unique('Kept')
    const gone = unique('Gone')
    await send(browser, url, kept)
    await send(browser, url, gone)
    await openTab(page)

    await rowOf(page, gone).click()
    // The address of the file, as the download asks for it
    const signed = page.waitForResponse(response => response.url().endsWith('/api/files/sign'))
    const started = page.waitForEvent('download')
    await downloadButton(page).click()
    const fileUrl = Object.values((await (await signed).json()).urls)[0] as string
    await started
    await detail(page).getByTestId('web-form-delete-submission').click()
    // The delete asks first
    await expect(rows(page)).toHaveCount(2)
    await page.getByTestId('web-form-delete-confirm').click()

    await expect(detail(page)).toBeHidden()
    await expect(rows(page)).toHaveText([new RegExp(kept)])
    expect((await page.request.get(fileUrl)).status()).toBe(404)
})

test('the publish and submissions tabs work at 390×844', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Phone')
    const name = unique('Phone')
    await send(browser, url, name)
    await page.setViewportSize(PHONE)
    await page.getByTestId('form-tab-publish').click()
    await expect(page.getByTestId('web-form-embed-code')).toBeVisible()

    await openTab(page)
    await expect(rowOf(page, name)).toBeInViewport()
    // Cards, so there is no head of a table, and nothing to scroll to the side
    await expect(page.getByText('Received', { exact: true })).toHaveCount(0)
    const sizes = await page
        .getByTestId('web-form-submissions')
        .evaluate(el => [el.scrollWidth, el.clientWidth])
    expect(sizes[0]).toBeLessThanOrEqual(sizes[1])

    await rowOf(page, name).click()
    await expect(detail(page).getByText(name, { exact: true })).toBeVisible()
    await expect(detail(page).getByTestId('web-form-delete-submission')).toBeInViewport()
})

test('a member cannot open the submissions of a form', async ({ page, browser, newMember }) => {
    const url = await buildAndPublish(page, 'Private')
    await send(browser, url, unique('Private'))
    await openTab(page)
    await expect(rows(page)).toHaveCount(1)
    const address = page.url()

    const member = await newMember('member')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, member.email, member.password, { startAt: address })

    await expect(
        other.getByText('Only an owner or admin can change this.', { exact: true })
    ).toBeVisible()
    await expect(rows(other)).toHaveCount(0)
    await expect(other.getByTestId('form-tab-submissions')).toHaveCount(0)
    await context.close()
})

/** A second browser of the owner, at the editor that `page` shows. */
async function secondAdmin(browser: Browser, page: Page) {
    const context = await browser.newContext()
    const other = await context.newPage()
    await login(other, { startAt: page.url() })
    await expect(other.getByTestId('form-editor')).toBeVisible()
    return { page: other, close: () => context.close() }
}

/** Submits `count` forms whose names are "`name` 1", "`name` 2" and so on. */
const postNamed = (url: string, name: string, count = 1) =>
    postSubmissions(url, count, (form, index) => ({
        [form.fields[0].key]: `${name} ${index + 1}`,
    }))

const ROWS_OF_TABLE = 120

const RICH: ExtraField[] = [
    { kind: 'table', label: 'Parts', columns: ['Part'] },
    { kind: 'checklist', label: 'Tasks' },
    { kind: 'date', label: 'Due', time: true },
    {
        kind: 'select',
        label: 'Tags',
        multiple: true,
        options: [
            ['First', 'a'],
            ['Second', 'b'],
        ],
    },
]

function richAnswers(form: Parameters<Parameters<typeof postSubmissions>[2]>[0]) {
    const field = (label: string) => {
        const found = form.fields.find(one => one.label === label)
        if (!found) throw new Error(`no field ${label}`)
        return found
    }
    const column = field('Parts').columns?.find(one => one.label === 'Part')?.key
    if (!column) throw new Error('no column Part')
    const parts = Array.from({ length: ROWS_OF_TABLE }, (_, index) => ({
        id: `r${index}`,
        [column]: `Nut ${index + 1}`,
    }))
    return {
        [field('Name').key]: 'Rich',
        [field('Parts').key]: parts,
        [field('Tasks').key]: [
            { id: '1', text: 'Buy', done: true },
            { id: '2', text: 'Build', done: false },
        ],
        [field('Due').key]: '2026-03-01T14:30',
        [field('Tags').key]: ['a', 'b'],
    }
}

test('the open submission shows a table, a checklist, a date and many choices', async ({
    page,
}) => {
    const url = await buildAndPublish(page, 'Rich', { fields: RICH })
    await postSubmissions(url, 1, richAnswers)
    await openTab(page)
    await rowOf(page, 'Rich').click()
    const open = detail(page)

    // The time in the zone and the words of the browser
    await expect(open.getByTestId('web-form-submission-received')).toHaveText(
        /[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}/
    )
    await expect(open.getByText('Mar 1, 2026, 2:30 PM', { exact: true })).toBeVisible()
    await expect(open.getByText('First, Second', { exact: true })).toBeVisible()
    await expect(open.getByText('Done', { exact: true })).toBeVisible()
    await expect(open.getByText('Buy', { exact: true })).toBeVisible()
    await expect(open.getByText('Not done', { exact: true })).toBeVisible()
    await expect(open.getByText('Build', { exact: true })).toBeVisible()

    // A large table shows in parts
    await expect(open.getByText('Nut 50', { exact: true })).toBeAttached()
    await expect(open.getByText('Nut 51', { exact: true })).toHaveCount(0)
    await open.getByRole('button', { name: 'Show more rows' }).click()
    await expect(open.getByText('Nut 100', { exact: true })).toBeAttached()
    await open.getByRole('button', { name: 'Show more rows' }).click()
    await expect(open.getByText(`Nut ${ROWS_OF_TABLE}`, { exact: true })).toBeAttached()
    await expect(open.getByRole('button', { name: 'Show more rows' })).toHaveCount(0)

    await page.setViewportSize(PHONE)
    const sideways = await open.evaluate(el =>
        [el, ...el.querySelectorAll('*')].some(node => node.scrollWidth > node.clientWidth + 1)
    )
    expect(sideways).toBe(false)
})

test('the list stays when another admin adds a text field', async ({ page, browser }) => {
    const calls: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const frame = JSON.parse(String(payload))
            if (frame.name === 'core.formSubmissions') calls.push(frame.id)
        })
    )
    // Before the app loads: the reader collects its signals with a timer of the page
    await page.clock.install()
    const url = await buildAndPublish(page, 'Changed')
    await postNamed(url, 'Stays')
    await openTab(page)
    await expect(rows(page)).toHaveCount(1)
    // Longer than the reader waits to collect its signals
    await page.clock.runFor(3_000)
    expect(calls).toHaveLength(1)

    const other = await secondAdmin(browser, page)
    const [pageKey] = await pageKeys(other.page)
    await addField(other.page, pageKey, 'text', 'Town')
    await saveForm(other.page)
    await other.close()

    // The open submission has the new form
    await rowOf(page, 'Stays 1').click()
    await expect(detail(page).getByText('Town', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    // The old rows stay while the new read runs
    await expect(rows(page)).toHaveText([/Stays 1/])
    await expect.poll(() => calls.length).toBe(2)
    // The signals of the change are in: the second call shows it. This runs the timer of one that is still collected
    await page.clock.runFor(3_000)
    await expect(rows(page)).toHaveText([/Stays 1/])
    expect(calls).toHaveLength(2)
})

test('a delete by another admin, and the focus after a delete', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Focus')
    // In one call, which waits the minimum fill time one time
    const names = ['Oldest', 'Middle', 'Newest']
    await postSubmissions(url, names.length, (form, index) => ({
        [form.fields[0].key]: `${names[index]} 1`,
    }))
    await openTab(page)
    await expect(rows(page)).toHaveCount(3)

    await rowOf(page, 'Middle').click()
    await detail(page).getByTestId('web-form-delete-submission').click()
    await page.getByTestId('web-form-delete-confirm').click()
    await expect(rows(page)).toHaveCount(2)
    await expect(rowOf(page, 'Oldest')).toBeFocused()

    // With no next row, the title
    await rowOf(page, 'Oldest').click()
    await detail(page).getByTestId('web-form-delete-submission').click()
    await page.getByTestId('web-form-delete-confirm').click()
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByTestId('web-form-submissions-title')).toBeFocused()

    await rowOf(page, 'Newest').click()
    await expect(detail(page).getByText('Newest 1', { exact: true })).toBeVisible()
    const other = await secondAdmin(browser, page)
    await openTab(other.page)
    await rowOf(other.page, 'Newest').click()
    await detail(other.page).getByTestId('web-form-delete-submission').click()
    await other.page.getByTestId('web-form-delete-confirm').click()
    await expect(other.page.getByText('No submissions yet.')).toBeVisible()
    await other.close()

    await expect(detail(page).getByText('This submission was deleted.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
})

test('Show more gives the submissions after the first 50', async ({ page }) => {
    const url = await buildAndPublish(page, 'Many')
    await postNamed(url, 'Many', 51)
    await openTab(page)
    await expect(rows(page)).toHaveCount(50)
    // The oldest, whose name ends its row
    await expect(rowOf(page, /Many 1$/)).toHaveCount(0)
    await page.getByTestId('web-form-submissions-more').click()
    await expect(rows(page)).toHaveCount(51)
    await expect(rows(page).last()).toHaveText(/Many 1$/)
    await expect(page.getByTestId('web-form-submissions-more')).toHaveCount(0)
})

test('a list that does not load says so, and loads at the next try', async ({ page }) => {
    let isRefused = true
    // Answers the call in place of the server
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (!isRefused || frame.name !== 'core.formSubmissions') {
                server.send(message)
                return
            }
            const error = { code: 'server_error', message: 'the server could not answer' }
            socket.send(JSON.stringify({ t: 'callResult', id: frame.id, ok: false, error }))
        })
    })
    const url = await buildAndPublish(page, 'Fails')
    await postNamed(url, 'Later')
    await openTab(page)
    await expect(page.getByText('The submissions did not load.')).toBeVisible()
    await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0)

    isRefused = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(rows(page)).toHaveText([/Later 1/])
    await expect(page.getByText('The submissions did not load.')).toHaveCount(0)
})

test('the id of a file never shows while the file rows load', async ({ page, browser }) => {
    const held: (() => void)[] = []
    let isHeld = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        const files = new Set<string>()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.collection === 'core/form_submission_files') files.add(frame.id)
            server.send(message)
        })
        server.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (isHeld && (files.has(frame.sub) || files.has(frame.id))) {
                held.push(() => socket.send(message))
                return
            }
            socket.send(message)
        })
    })
    const url = await buildAndPublish(page, 'Ids')
    await send(browser, url, 'Slow')
    await openTab(page)
    await rowOf(page, 'Slow').click()
    await expect.poll(() => held.length).toBeGreaterThan(0)
    // The time shows that the row of the submission is here. The rows of its files are still held
    await expect(detail(page).getByTestId('web-form-submission-received')).toBeVisible()
    await expect(detail(page).getByText(/^[0-9A-Z]{26}$/)).toHaveCount(0)

    isHeld = false
    for (const release of held) release()
    await expect(detail(page).getByText(RESUME.name, { exact: true })).toBeVisible()
    await expect(detail(page).getByText('Slow', { exact: true })).toBeVisible()
    await expect(detail(page).getByText(/^[0-9A-Z]{26}$/)).toHaveCount(0)
})
