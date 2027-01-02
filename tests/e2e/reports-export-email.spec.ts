import type { Locator, Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { TEST_USER_EMAIL } from './helpers'
import { openExportMenu } from './report-view-helpers'
import {
    loginAsShippedOwner,
    openTeamBalance,
    TEAM_BALANCE_TITLE,
    uniqueName,
} from './reports-helpers'

/**
 * Report exports (email): "Email report…" in the Export menu, its dialog, the send
 * and its refusals, the row's state while the server cannot send, and the phone's
 * "⋯" entry and sheet. Each test signs in as the shipped reports' owner, opens the
 * stub's shipped "Stub team balance", and sends to addresses no other test uses:
 * the test server keeps each mail, which the test reads back by recipient.
 *
 * `page.route` fakes only what the server cannot be made to give: a 429 refusal,
 * a held send, and the email status (false, held, failed).
 */

const DESKTOP = { width: 1600, height: 900 }
const PHONE = { width: 390, height: 844 }
const RATE_LIMIT = 'You have sent 20 report emails in the last hour. Try again later.'
const NOT_SET_UP = 'Email sending is not set up'
const EMAIL_ROUTE = '**/api/salesstub/reports/email'
const STATUS_ROUTE = '**/api/core/reports/email-status'

/** An email address no other test, worker or run uses. */
function uniqueAddress(prefix: string): string {
    return `${uniqueName(prefix).toLowerCase().replace(/\s+/g, '-')}@example.test`
}

async function openReport(page: Page) {
    await loginAsShippedOwner(page)
    await page.setViewportSize(DESKTOP)
    await openTeamBalance(page)
    await expect(page.getByTestId('report-export-open')).toBeEnabled()
}

/** Opens the dialog with the mouse: the Export menu, then "Email report…". */
async function openEmailDialog(page: Page) {
    await openExportMenu(page)
    await page.getByTestId('report-export-email').click()
    await expect(page.getByTestId('report-email-to')).toBeFocused()
}

const sentToast = (page: Page, title: string): Locator =>
    page.getByTestId('toast-card').filter({ hasText: title })

const mailsTo = async (server: TestServer, address: string) =>
    server.mail({ kind: 'app', to: address })

/** The one mail to the address. The dialog closes only after the server has answered, so it is there. */
async function mailTo(server: TestServer, address: string) {
    const [mail, ...others] = await mailsTo(server, address)
    expect(others).toEqual([])
    if (!mail) throw new Error(`no mail to ${address}`)
    return mail
}

/** The number of the `report.email` entries with this recipient, read as the admin (a read only). */
async function auditEntriesOf(server: TestServer, recipient: string) {
    const admin = await server.signInAs(TEST_USER_EMAIL)
    const response = await admin.fetch('/api/ferrobase/v1/records/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            collection: 'core/audit_logs',
            where: { verb: { _eq: 'report.email' } },
            limit: 1000,
        }),
    })
    expect(response.ok).toBe(true)
    const found: { records: { metadata?: { recipients?: string[] } }[] } = await response.json()
    return found.records.filter(row => row.metadata?.recipients?.includes(recipient)).length
}

const refusal = (status: number, code: string, message: string) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code, message } }),
})

test.describe('report-exports: email', () => {
    test('send a report from the keyboard', async ({ page, server }) => {
        await openReport(page)
        const periodWords = (await page.getByTestId('report-document-period').textContent()) ?? ''
        expect(periodWords).not.toBe('')

        await openExportMenu(page)
        const emailRow = page.getByTestId('report-export-email')
        await expect(emailRow).toHaveAttribute('role', 'menuitem')
        await expect(emailRow).toContainText('Email report…')
        await emailRow.click()

        // From here on, the keyboard only.
        const dialog = page.getByTestId('report-email-dialog')
        await expect(page.getByTestId('report-email-to')).toBeFocused()
        await expect(page.getByTestId('report-email-subject')).toHaveValue(
            `${TEAM_BALANCE_TITLE} — ${periodWords}`
        )
        await expect(page.getByTestId('report-email-message')).toHaveValue(
            new RegExp(`^Hello,[\\s\\S]*${TEAM_BALANCE_TITLE}`)
        )
        const attachment = page.getByTestId('report-email-attachment')
        await expect(attachment).toHaveText(/\.pdf$/)
        const attachmentName = (await attachment.textContent()) ?? ''

        const first = uniqueAddress('email kb to')
        const second = uniqueAddress('email kb to')
        const cc = uniqueAddress('email kb cc')
        await page.keyboard.type(`${first}, ${second}`)
        await page.keyboard.press('Tab')
        await expect(page.getByTestId('report-email-cc')).toBeFocused()
        await page.keyboard.type(cc)
        await page.keyboard.press('ControlOrMeta+Enter')

        await expect(dialog).toHaveCount(0)
        await expect(sentToast(page, `Report sent to ${first} and 2 others`)).toBeVisible()
        const sent = await mailTo(server, first)
        expect(sent.recipients?.to.map(one => one.address)).toEqual([first, second])
        expect(sent.recipients?.cc?.map(one => one.address)).toEqual([cc])
        expect(sent.subject).toBe(`${TEAM_BALANCE_TITLE} — ${periodWords}`)
        expect(sent.attachments?.map(one => one.name)).toEqual([attachmentName])
        expect(sent.fromName).toContain(' via ')
        expect(await auditEntriesOf(server, first)).toBe(1)

        // Opened again, the dialog keeps no address.
        await openEmailDialog(page)
        await expect(page.getByTestId('report-email-to')).toHaveValue('')
        await expect(page.getByTestId('report-email-cc')).toHaveValue('')
        const cancelled = uniqueAddress('email kb cancelled')
        await page.keyboard.type(cancelled)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        expect(await mailsTo(server, cancelled)).toEqual([])
    })

    test('a send that cannot go keeps the form', async ({ page, context }) => {
        await openReport(page)
        let sends = 0
        page.on('request', request => {
            if (request.method() === 'POST' && request.url().endsWith('/reports/email')) sends++
        })
        await openEmailDialog(page)
        const dialog = page.getByTestId('report-email-dialog')
        const to = page.getByTestId('report-email-to')
        const send = page.getByTestId('report-email-send')

        // Field errors draw inline, and nothing is sent.
        await to.fill('not-an-address')
        await page.keyboard.press('ControlOrMeta+Enter')
        await expect(
            dialog.getByText('not-an-address is not an email address', { exact: true })
        ).toBeVisible()
        await to.fill(Array.from({ length: 11 }, (_, i) => `p${i}@example.test`).join(', '))
        await page.keyboard.press('ControlOrMeta+Enter')
        await expect(
            dialog.getByText('Use at most 10 addresses in To and Cc', { exact: true })
        ).toBeVisible()
        expect(sends).toBe(0)

        // A server refusal shows in the summary and keeps every typed value.
        const address = uniqueAddress('email refused')
        const subject = uniqueName('Refused subject')
        await to.fill(address)
        await page.getByTestId('report-email-subject').fill(subject)
        await page.route(EMAIL_ROUTE, route =>
            route.fulfill(refusal(429, 'rate_limited', RATE_LIMIT))
        )
        await send.click()
        await expect(page.getByTestId('report-email-refusal')).toContainText(RATE_LIMIT)
        await expect(to).toHaveValue(address)
        await expect(page.getByTestId('report-email-subject')).toHaveValue(subject)
        await expect(send).toBeEnabled()
        await page.unrouteAll({ behavior: 'wait' })

        // While a send is held, the buttons wait and say so.
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        await page.route(EMAIL_ROUTE, async route => {
            await held
            await route.fulfill({ json: { sent: true, recipients: 1 } })
        })
        await send.click()
        await expect(send).toHaveText(/^Sending…/)
        await expect(send).toBeDisabled()
        await expect(page.getByTestId('report-email-cancel')).toBeDisabled()
        release()
        await expect(dialog).toHaveCount(0)
        await page.unrouteAll({ behavior: 'wait' })
        expect(sends).toBe(2)

        // Offline, Send waits and the typed values stay.
        await openEmailDialog(page)
        const offline = uniqueAddress('email offline')
        await to.fill(offline)
        await expect(send).toBeEnabled()
        const notice = page.getByText('Offline — waiting for a connection', { exact: true })
        await context.setOffline(true)
        await expect(notice).toBeVisible()
        await expect(send).toBeDisabled()
        await context.setOffline(false)
        await expect(notice).toBeHidden()
        await expect(send).toBeEnabled()
        await expect(to).toHaveValue(offline)
    })

    test('"Email report…" is offered only when the server can send', async ({ page }) => {
        // The status is read once when the report view mounts; it is held from the start.
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        await page.route(STATUS_ROUTE, async route => {
            await held
            await route.fulfill(refusal(500, 'server_error', 'Something went wrong.'))
        })
        await openReport(page)
        const emailRow = page.getByTestId('report-export-email')
        const description = page.getByTestId('report-export-email-description')
        const dialog = page.getByTestId('report-email-dialog')

        // Not answered yet: disabled, with no second line.
        await openExportMenu(page)
        await expect(emailRow).toHaveAttribute('aria-disabled', 'true')
        await expect(description).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(emailRow).toHaveCount(0)

        // The read failed: the row is offered, and the send's own refusal covers it.
        release()
        await openExportMenu(page)
        await expect(emailRow).not.toHaveAttribute('aria-disabled', 'true')
        await emailRow.click()
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await page.unrouteAll({ behavior: 'wait' })

        // The server cannot send: disabled, saying why, and a press opens nothing.
        await page.route(STATUS_ROUTE, route => route.fulfill({ json: { canSend: false } }))
        const answered = page.waitForResponse(r => r.url().includes('/reports/email-status'))
        await openTeamBalance(page)
        await answered
        await openExportMenu(page)
        await expect(emailRow).toHaveAttribute('aria-disabled', 'true')
        await expect(description).toHaveText(NOT_SET_UP)
        await emailRow.click({ force: true })
        await expect(dialog).toHaveCount(0)
        await page.unrouteAll({ behavior: 'wait' })
    })

    test('on a phone "⋯" holds the entry and the dialog is a sheet', async ({ page, server }) => {
        await openReport(page)
        await page.setViewportSize(PHONE)
        await expect(page.getByTestId('report-export-open')).toHaveCount(0)
        await openExportMenu(page)
        await page.getByTestId('report-export-email').click()

        // A core Sheet has no dialog role: it is found by its title.
        await expect(page.getByText('Email report', { exact: true })).toBeVisible()
        await page.getByText('Excel', { exact: true }).click()
        const attachment = page.getByTestId('report-email-attachment')
        await expect(attachment).toHaveText(/\.xlsx$/)
        const attachmentName = (await attachment.textContent()) ?? ''

        const address = uniqueAddress('email phone')
        await page.getByTestId('report-email-to').fill(address)
        await page.getByTestId('report-email-send').click()
        await expect(sentToast(page, `Report sent to ${address}`)).toBeVisible()
        const sent = await mailTo(server, address)
        expect(sent.attachments?.map(one => one.name)).toEqual([attachmentName])
    })
})
