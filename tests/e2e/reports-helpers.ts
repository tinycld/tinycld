// Helpers of the specs of the reports.
import type { Locator, Page } from '@playwright/test'
import { newUserId as newRowId } from './harness/accounts'
import type { TestServer } from './harness/test'
import { TEST_USER_EMAIL } from './helpers'

export const hubRow = (page: Page, title: string): Locator =>
    page
        .locator('[data-testid^="reports-hub-row-"]:not([data-testid*="-menu-"])')
        .filter({ has: page.getByText(title, { exact: true }) })

export const rowMenu = (page: Page, title: string): Locator =>
    hubRow(page, title).locator('[data-testid^="reports-hub-row-menu-"]')

export const hubAction = (page: Page, id: string): Locator =>
    page.getByTestId(`reports-hub-action-${id}`)

let counter = 0

/** A title or a name that no other test of the worker uses. */
export function uniqueName(prefix: string): string {
    counter += 1
    return `${prefix} ${process.env.TEST_WORKER_INDEX ?? '0'}-${Date.now().toString(36)}-${counter}`
}

type Row = Record<string, unknown>

// Writes from Node and with a session of its own, so no page changes. The seeded owner writes, unless `email` names another.
async function insertAs(
    server: TestServer,
    writes: (writer: string) => { collection: string; row: Row }[],
    email = TEST_USER_EMAIL
): Promise<void> {
    const writer = await server.signInAs(email)
    const ops = writes(writer.id).map(write => ({ op: 'insert', ...write }))
    // The server limits the size of one body
    const size = 50
    for (let start = 0; start < ops.length; start += size) {
        const response = await writer.fetch('/api/ferrobase/v1/records/write', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newRowId() },
            body: JSON.stringify({ ops: ops.slice(start, start + size) }),
        })
        if (!response.ok) throw new Error(`the server refused the rows: ${await response.text()}`)
    }
}

const reportRow = (input: {
    id: string
    owner: string
    title: string
    description?: string
    source?: string
}) => {
    const { source = 'widgets.orders', ...row } = input
    return {
        collection: 'core/reports',
        row: {
            ...row,
            spec: { version: 4, source, columns: [{ id: 'name', path: [{ field: 'name' }] }] },
        },
    }
}

/**
 * Makes reports, as their owner and under the rules. A spec seeds them this way because the app has no screen that makes
 * a report yet: these tests are of the list and of sharing, and cover no write of a new report. It returns the ids.
 */
export async function seedReports(
    server: TestServer,
    reports: readonly { title: string; source?: string; description?: string }[],
    email?: string
): Promise<string[]> {
    const rows = reports.map(report => ({ id: newRowId(), ...report }))
    await insertAs(server, owner => rows.map(row => reportRow({ ...row, owner })), email)
    return rows.map(row => row.id)
}

/** A share of a report with a person or a group, written by the seeded owner. It returns the id of the share. */
export async function seedShares(
    server: TestServer,
    shares: readonly ({ report: string; role: 'viewer' | 'editor' } & (
        | { user: string }
        | { group_id: string }
    ))[]
): Promise<string[]> {
    const rows = shares.map(share => ({ id: newRowId(), ...share }))
    await insertAs(server, () => rows.map(row => ({ collection: 'core/report_shares', row })))
    return rows.map(row => row.id)
}

/** Makes a group with one person, and returns its id. The screen of the groups has its own spec. */
export async function seedGroup(server: TestServer, name: string, member: string): Promise<string> {
    const group = newRowId()
    await insertAs(server, () => [
        { collection: 'user_groups', row: { id: group, name } },
        { collection: 'group_members', row: { id: newRowId(), group_id: group, user: member } },
    ])
    return group
}
