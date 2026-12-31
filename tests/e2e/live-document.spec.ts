// A document that two people have open: their edits, their presence, an outage and a change of the right. The page is in
// the fixture package `livestub`. `use-document-room.test.ts` of core has each case of the room itself.
import type { Browser, Page } from '@playwright/test'
import { withName } from './comment-steps'
import { type NewMember, newMemberOf } from './harness/accounts'
import { expect, test } from './harness/test'
import { layoutSizeOf, loginAs, openSettings, PHONE, realtimeOutage } from './helpers'

const LIST = '/livestub'

const body = (page: Page) => page.getByRole('textbox', { name: 'Body', exact: true })
const statusOf = (page: Page) => page.getByTestId('document-status')
const avatarsOf = (page: Page) => page.getByTestId(/^live-avatars-item-/)
const caretOf = (page: Page, name: string) =>
    page.locator('.collaboration-carets__label').filter({ hasText: name })

/** Waits until the person can type: the room is synced and the right to edit is there. */
async function canType(page: Page): Promise<void> {
    await expect(body(page)).toHaveAttribute('contenteditable', 'true')
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
    await body(page).click()
    await page.keyboard.press('ControlOrMeta+ArrowDown')
    await page.keyboard.press('End')
    await page.keyboard.type(text)
}

/** Signs in as `owner`, makes a page on the list and opens it. The result is the address of the page. */
async function newPage(page: Page, owner: NewMember, startAt: string = LIST): Promise<string> {
    await loginAs(page, owner.email, owner.password, { startAt })
    const title = `Page of ${owner.id}`
    const field = page.getByRole('textbox', { name: 'New page', exact: true })
    await field.fill(title)
    await field.press('Enter')
    await expect(field).toHaveValue('')
    await page.getByRole('link', { name: `Open ${title}`, exact: true }).click()
    await canType(page)
    return new URL(page.url()).pathname
}

/** A browser of its own for `member`, on the page at `path`. */
async function openPageAs(
    browser: Browser,
    member: NewMember,
    path: string,
    prepare: (page: Page) => Promise<unknown> = async () => undefined
) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await prepare(page)
    await loginAs(page, member.email, member.password, { startAt: path })
    await canType(page)
    return { page, context }
}

test('two people type in one document and see each other', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    await expect(avatarsOf(page)).toHaveCount(0)
    const other = await openPageAs(browser, bea, path)

    await typeAtEnd(page, 'Hello from Ann.')
    await expect(body(other.page)).toContainText('Hello from Ann.')
    await typeAtEnd(other.page, ' Hello from Bea.')
    await expect(body(page)).toContainText('Hello from Ann. Hello from Bea.')

    await expect(avatarsOf(page)).toHaveCount(1)
    await expect(avatarsOf(other.page)).toHaveCount(1)
    await expect(caretOf(page, bea.name)).toBeVisible()
    await expect(caretOf(other.page, ann.name)).toBeVisible()
    // All is saved, so there is nothing to say, and both parts of the page have the one room
    await expect(statusOf(page)).toHaveText('')
    await expect(page.getByTestId('live-second')).toHaveText('synced, can edit')
    await other.context.close()
})

test('a person who leaves the page leaves the document, and one in two tabs is there once', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)
    await expect(avatarsOf(page)).toHaveCount(1)

    await openSettings(other.page)
    await expect(avatarsOf(page)).toHaveCount(0)
    await other.page.goBack()
    await canType(other.page)
    await expect(avatarsOf(page)).toHaveCount(1)

    const second = await other.context.newPage()
    await second.goto(path)
    await canType(second)
    await typeAtEnd(second, 'From the second tab.')
    await expect(body(page)).toContainText('From the second tab.')
    await expect(avatarsOf(page)).toHaveCount(1)
    // The own person is not in the list
    await expect(avatarsOf(second)).toHaveCount(1)
    await expect(avatarsOf(other.page)).toHaveCount(1)

    await second.close()
    await expect(avatarsOf(page)).toHaveCount(1)
    await other.page.close()
    await expect(avatarsOf(page)).toHaveCount(0)
    await other.context.close()
})

test('text of an outage is not saved until the connection is back, and then arrives once', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    let outage: Awaited<ReturnType<typeof realtimeOutage>> | undefined
    const other = await openPageAs(browser, bea, path, async second => {
        outage = await realtimeOutage(second)
    })
    await typeAtEnd(page, 'One. ')
    await expect(body(other.page)).toContainText('One.')

    outage?.begin()
    await expect(statusOf(other.page)).toHaveText('Offline')
    await typeAtEnd(other.page, 'Two.')
    await expect(statusOf(other.page)).toHaveText('Offline. Not saved yet')
    await expect(avatarsOf(page)).toHaveCount(0)
    await expect(body(page)).not.toContainText('Two.')

    await outage?.end()
    await expect(body(page)).toHaveText(/^One\. Two\./)
    await expect(body(page)).not.toContainText('Two.Two.')
    await expect(statusOf(other.page)).toHaveText('')
    await expect(avatarsOf(page)).toHaveCount(1)
    await expect(avatarsOf(other.page)).toHaveCount(1)
    await other.context.close()
})

test('edits of an outage survive a move to another page and back', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const outage = await realtimeOutage(page)
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)

    outage.begin()
    await expect(statusOf(page)).toHaveText('Offline')
    await typeAtEnd(page, 'Written offline.')
    await expect(statusOf(page)).toHaveText('Offline. Not saved yet')
    await openSettings(page)
    await expect(body(other.page)).not.toContainText('Written offline.')
    // Longer than a room with no part stays when all is saved, so only the unsaved text keeps this one
    await page.waitForTimeout(2_000)

    // The text goes out while no part of the app shows it
    await outage.end()
    await expect(body(other.page)).toHaveText(/Written offline\./)
    await page.goBack()
    await expect(body(page)).toContainText('Written offline.')
    await expect(statusOf(page)).toHaveText('')
    await other.context.close()
})

test('the right to edit and to read goes away and comes back', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)
    await typeAtEnd(other.page, 'Of Bea.')
    await expect(body(page)).toContainText('Of Bea.')
    await expect(statusOf(other.page)).toHaveText('')

    await page.getByRole('button', { name: 'Let others read', exact: true }).click()
    await expect(body(other.page)).toHaveAttribute('contenteditable', 'false')
    await expect(body(other.page)).toContainText('Of Bea.')
    await expect(statusOf(other.page)).toHaveText('You can only read this document')
    await expect(other.page.getByTestId('live-second')).toHaveText('readOnly, cannot edit')

    await page.getByRole('button', { name: 'Let others edit', exact: true }).click()
    await canType(other.page)
    await typeAtEnd(other.page, ' Again.')
    await expect(body(page)).toContainText('Of Bea. Again.')

    await page.getByRole('button', { name: 'Let others none', exact: true }).click()
    await expect(other.page.getByTestId('live-missing')).toBeVisible()
    await typeAtEnd(page, ' Secret.')
    await expect(statusOf(page)).toHaveText('')
    await expect(other.page.getByText('Secret.')).toHaveCount(0)

    // A new room, after the one that the server ended
    await page.getByRole('button', { name: 'Let others edit', exact: true }).click()
    await canType(other.page)
    await expect(body(other.page)).toContainText('Secret.')
    await other.context.close()
})

test('presence and an edit on a phone', async ({ page, browser, server, newMember }) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)
    await page.setViewportSize(PHONE)
    await other.page.setViewportSize(PHONE)

    await expect(avatarsOf(page)).toHaveCount(1)
    await expect(avatarsOf(other.page)).toHaveCount(1)
    await typeAtEnd(other.page, 'From a phone.')
    await expect(body(page)).toContainText('From a phone.')
    await expect(statusOf(other.page)).toHaveText('')

    await page.getByRole('button', { name: 'Let others read', exact: true }).click()
    await expect(statusOf(other.page)).toHaveText('You can only read this document')
    // One line of the small text
    expect((await layoutSizeOf(statusOf(other.page))).height).toBeLessThanOrEqual(20)
    await other.context.close()
})

test('a page whose record is not loaded says that it is offline, and opens by itself', async ({
    page,
    newMember,
}) => {
    const ann = await newMember()
    const outage = await realtimeOutage(page)
    await newPage(page, ann)
    await typeAtEnd(page, 'Still here.')
    await expect(statusOf(page)).toHaveText('')
    // No part of the app holds the record of the page after the move
    await openSettings(page)
    outage.begin()
    await page.goBack()
    await expect(page.getByTestId('page-offline')).toHaveText(
        'You are offline. This page opens when the connection is back.'
    )
    await expect(page.getByTestId('live-page')).toHaveCount(0)

    await outage.end()
    await expect(body(page)).toContainText('Still here.')
    await expect(page.getByTestId('page-offline')).toHaveCount(0)
})

// A server of its own: the test moves its clock past the delay of the derived text
test('the server stores the text of the document', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const ann = await newMemberOf(server)
    const path = await newPage(page, ann, `${server.url}${LIST}`)
    await typeAtEnd(page, 'Stored text.')
    await expect(statusOf(page)).toHaveText('')
    await openSettings(page)
    await page.goBack()
    await expect(body(page)).toContainText('Stored text.')

    const id = path.split('/').at(-1) ?? ''
    await expect
        .poll(async () => {
            await server.clock.advance(11_000)
            return (await server.records.get('livestub/pages', id))?.body_text
        })
        .toBe('Stored text.')
    await page.getByRole('button', { name: 'Read the stored text', exact: true }).click()
    await expect(page.getByTestId('live-stored')).toHaveText('Stored text.')
})
