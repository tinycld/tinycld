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

// Writes as the seeded owner, from Node and with a session of its own, so no page changes.
async function insertAsOwner(
    server: TestServer,
    writes: (owner: string) => { collection: string; row: Row }[]
): Promise<void> {
    const owner = await server.signInAs(TEST_USER_EMAIL)
    const ops = writes(owner.id).map(write => ({ op: 'insert', ...write }))
    const response = await owner.fetch('/api/ferrobase/v1/records/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newRowId() },
        body: JSON.stringify({ ops }),
    })
    if (!response.ok) throw new Error(`the server refused the rows: ${await response.text()}`)
}

/**
 * Makes reports of the seeded owner, as that user and under the rules. A spec seeds them this way because the app has no
 * screen that makes a report yet: these tests are of the list and of sharing, and cover no write of a new report.
 */
export async function seedReports(
    server: TestServer,
    reports: readonly { title: string; source?: string }[]
): Promise<void> {
    await insertAsOwner(server, owner =>
        reports.map(({ title, source = 'widgets.orders' }) => ({
            collection: 'core/reports',
            row: {
                id: newRowId(),
                owner,
                title,
                spec: { version: 4, source, columns: [{ id: 'name', path: [{ field: 'name' }] }] },
            },
        }))
    )
}

/** Makes a group with one person. The screen of the groups has its own spec. */
export async function seedGroup(server: TestServer, name: string, member: string): Promise<void> {
    const group = newRowId()
    await insertAsOwner(server, () => [
        { collection: 'user_groups', row: { id: group, name } },
        { collection: 'group_members', row: { id: newRowId(), group_id: group, user: member } },
    ])
}
