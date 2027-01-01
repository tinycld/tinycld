// What the two specs of the audit log share.
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { newUserId, ownerOf } from './harness/accounts'
import { expect, type TestServer } from './harness/test'
import { openSettingsItem } from './helpers'

export const search = (page: Page) => page.getByRole('textbox', { name: 'Search the changes' })
// The list can draw its rows in another order than the one on the screen, so a test finds a row by its text
export const rows = (page: Page) => page.getByTestId('audit-row')
export const rowWith = (page: Page, text: string) => rows(page).filter({ hasText: text })

export async function openAuditLog(page: Page) {
    await openSettingsItem(page, 'Audit log')
    await expect(search(page)).toBeVisible()
}

/** A request to the data API of the server, as the seeded owner. */
// raw write: for many rows, and for rows that no screen of core makes. "Raw writes of a signed-in user" in
// docs/v1/test-harness.md names each setup
export async function askAsOwner(server: TestServer, path: string, body: unknown) {
    const auth = await ownerOf(server)
    const response = await auth.fetch(`/api/ferrobase/v1/records/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify(body),
    })
    const text = await response.text()
    expect(response.status, text).toBe(200)
    return text
}

export const insertAsOwner = (server: TestServer, collection: string, records: object[]) =>
    askAsOwner(server, 'write', {
        ops: records.map(row => ({ op: 'insert', collection, row: { id: newUserId(), ...row } })),
    })

export const sharedLabel = (name: string) => ({ name, color: 'red', scope: 'shared', user: null })

export const manyLabels = (name: string, length: number) =>
    Array.from({ length }, (_, index) => sharedLabel(`${name} ${index}`))

/**
 * 50 labels in each write: the hooks of one write have 100 ms, and 100 labels can take all of it on a slow runner. A
 * test that needs one time for all its entries makes its write itself.
 */
export async function insertLabels(server: TestServer, name: string, length: number) {
    const labels = manyLabels(name, length)
    for (let at = 0; at < labels.length; at += 50) {
        await insertAsOwner(server, 'core/labels', labels.slice(at, at + 50))
    }
}
