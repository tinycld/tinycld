// A document that two people have open: their edits, their presence, an outage and a change of the right. The page is in
// the fixture package `livestub`. `use-document-room.test.ts` of core has each case of the room itself.
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { withName } from './comment-steps'
import { type NewMember, newMemberOf } from './harness/accounts'
import { expect, test } from './harness/test'
import { layoutSizeOf, loginAs, openSettings, PHONE, realtimeOutage } from './helpers'

const LIST = '/a/livestub'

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

/**
 * Waits until the page has all of `text` and nothing else. `toHaveText` drops a space at the end, and each key can come
 * alone. A key that comes after the other person typed at the same place can go behind what they typed.
 */
async function expectAllOf(page: Page, text: string): Promise<void> {
    const textWithoutCarets = () =>
        body(page).evaluate(element => {
            const copy = element.cloneNode(true) as Element
            for (const caret of copy.querySelectorAll('.collaboration-carets__caret')) {
                caret.remove()
            }
            return copy.textContent
        })
    await expect.poll(textWithoutCarets).toBe(text)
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
    // The view around the text cuts what is above it, and both carets are on the first line
    const nameBox = await caretOf(page, bea.name).boundingBox()
    const textBox = await body(page).boundingBox()
    expect(nameBox?.y).toBeGreaterThanOrEqual(textBox?.y ?? Number.POSITIVE_INFINITY)
    // All is saved, so there is nothing to say, and both parts of the page have the one room
    await expect(statusOf(page)).toHaveText('')
    await expect(page.getByTestId('live-second')).toHaveText('synced, can edit')
    await other.context.close()
})

// full load: a second tab of the same person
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
    await expectAllOf(other.page, 'One. ')

    outage?.begin()
    await expect(statusOf(other.page)).toHaveText('Offline')
    await typeAtEnd(other.page, 'Two.')
    await expect(statusOf(other.page)).toHaveText('Offline. Not saved yet')
    // The server told that Bea is gone, so it had the time to send their text too
    await expect(avatarsOf(page)).toHaveCount(0)
    await expect(body(page)).not.toContainText('Two.')

    await outage?.end()
    await expect(body(page)).toHaveText(/^One\. Two\./)
    // The server has all that Bea's page sent, so a second copy would be here
    await expect(statusOf(other.page)).toHaveText('')
    await expectAllOf(page, 'One. Two.')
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
    // Before the app loads: the timers of the room then run on a clock that the test can move
    await page.clock.install()
    const outage = await realtimeOutage(page)
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)

    outage.begin()
    await expect(statusOf(page)).toHaveText('Offline')
    await typeAtEnd(page, 'Written offline.')
    await expect(statusOf(page)).toHaveText('Offline. Not saved yet')
    await openSettings(page)
    await expect(avatarsOf(other.page)).toHaveCount(0)
    await expect(body(other.page)).not.toContainText('Written offline.')
    // Longer than a room with no part stays when all is saved, so only the unsaved text keeps this one
    await page.clock.fastForward(2_000)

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

// full load: a new tab, which has no record of the page yet
test('a page whose record is not loaded says that it is offline, and opens by itself', async ({
    page,
    newMember,
}) => {
    const ann = await newMember()
    const outage = await realtimeOutage(page)
    const path = await newPage(page, ann)
    await typeAtEnd(page, 'Still here.')
    // The server has the text when another tab shows it. The empty status does not prove that, and the full load below
    // drops what was not sent
    const second = await page.context().newPage()
    await second.goto(path)
    await expect(body(second)).toContainText('Still here.')
    await second.close()
    await openSettings(page)
    // A full load, for a store with no record. After a move alone, the store can hold the record of the page that the
    // person left for up to a second more, until the browser is idle. The page then shows with its text
    await page.reload()
    // The rail shows an app only when the access of the user came. Without it, the shell opens no page of a package
    await expect(page.getByTestId('nav-shortcutstub')).toBeVisible()
    outage.begin()
    await page.goBack()
    await expect(page.getByTestId('page-offline')).toHaveText(
        'No connection to the server. This page opens when the connection is back.'
    )
    await expect(page.getByTestId('live-page')).toHaveCount(0)

    await outage.end()
    await expect(body(page)).toContainText('Still here.')
    await expect(page.getByTestId('page-offline')).toHaveCount(0)
})

const lostWork = (page: Page) => page.getByTestId('lost-work')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Presses "Save a copy" in the notice, and gives the name and the text of the file. */
async function saveCopy(page: Page): Promise<{ name: string; text: string }> {
    const started = page.waitForEvent('download')
    await lostWork(page).getByRole('button', { name: 'Save a copy', exact: true }).click()
    const download = await started
    return {
        name: download.suggestedFilename(),
        text: await readFile(await download.path(), 'utf8'),
    }
}

test('changes that wait while the right to edit is gone can be saved as a copy', async ({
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
    await typeAtEnd(page, 'Of Ann. ')
    await expectAllOf(other.page, 'Of Ann. ')

    outage?.begin()
    await expect(statusOf(other.page)).toHaveText('Offline')
    await typeAtEnd(other.page, 'Of Bea.')
    await button(page, 'Let others read').click()
    await expect(page.getByTestId('live-access')).toHaveText('Others: read')
    await outage?.end()

    await expect(lostWork(other.page)).toContainText(
        'You cannot change this document now. Your changes are sent when you can change it again.'
    )
    // The notice speaks, so the status says nothing
    await expect(statusOf(other.page)).toHaveText('')
    await expect(button(other.page, 'Open again')).toHaveCount(0)
    const copy = await saveCopy(other.page)
    expect(copy).toEqual({ name: `Page of ${ann.id}.md`, text: 'Of Ann. Of Bea.' })
    await expect(lostWork(other.page)).toContainText('A copy is saved.')

    // The changes stay, and go out when the right is back
    await button(page, 'Let others edit').click()
    await expect(body(page)).toContainText('Of Ann. Of Bea.')
    await expect(lostWork(other.page)).toHaveCount(0)
    await other.context.close()
})

test('a person who left the page is told that changes were not saved', async ({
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

    outage?.begin()
    await expect(statusOf(other.page)).toHaveText('Offline')
    await typeAtEnd(other.page, 'Left behind.')
    await openSettings(other.page)
    await button(page, 'Let others none').click()
    await expect(page.getByTestId('live-access')).toHaveText('Others: none')
    await outage?.end()

    await expect(lostWork(other.page)).toContainText(`Changes to “Page of ${ann.id}” are not saved`)
    await expect(lostWork(other.page)).toContainText(
        'This document was deleted, or you can no longer open it.'
    )
    // With no copy, "Dismiss" asks first
    await button(other.page, 'Dismiss').click()
    await expect(other.page.getByText('Without a copy, you can lose these changes.')).toBeVisible()
    await button(other.page, 'Cancel').click()
    // With a copy saved, nothing is left to tell of
    expect((await saveCopy(other.page)).text).toBe('Left behind.')
    await expect(lostWork(other.page)).toHaveCount(0)
    await other.context.close()
})

test('many notices of the shell scroll on a phone', async ({ page, newMember }) => {
    const ann = await newMember()
    await loginAs(page, ann.email, ann.password, { startAt: LIST })
    const field = page.getByRole('textbox', { name: 'New page', exact: true })
    const titles = [1, 2, 3].map(number => `Page ${number} of ${ann.id}`)
    for (const title of titles) {
        await field.fill(title)
        await field.press('Enter')
        await expect(field).toHaveValue('')
    }

    // By the keyboard, because the notices of the pages before cover the top of the app
    for (const [index, title] of titles.entries()) {
        await page.getByRole('link', { name: `Open ${title}`, exact: true }).press('Enter')
        await canType(page)
        await button(page, 'Write the locked part').press('Enter')
        await expect(lostWork(page)).toHaveCount(index + 1)
        await page.goBack()
        await expect(body(page)).toHaveCount(0)
    }
    // A low phone, so that the notices do not all fit
    const low = { ...PHONE, height: 500 }
    await page.setViewportSize(low)

    await expect(lostWork(page)).toHaveCount(titles.length)
    const notices = await layoutSizeOf(page.getByTestId('lost-work-notices'))
    expect(notices.height).toBeLessThanOrEqual(low.height * 0.6)
    await expect(lostWork(page).last()).not.toBeInViewport({ ratio: 1 })
    await lostWork(page).last().scrollIntoViewIfNeeded()
    await expect(lostWork(page).last()).toBeInViewport({ ratio: 1 })

    // Only the region for a screen reader has the heading and the sentence in one text
    const said = (number: number) =>
        page.getByText(`Changes to “Page ${number} of ${ann.id}” are not saved. The server`)
    await expect(said(3)).toHaveCount(1)
    await lostWork(page).last().getByRole('button', { name: 'Dismiss', exact: true }).click()
    await page.getByTestId('lost-work-confirm').click()
    await expect(lostWork(page)).toHaveCount(titles.length - 1)
    // A notice that was said is not said again
    await expect(said(2)).toHaveCount(0)
})

test('a refused change can be saved, and the document opens again, on a phone', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const path = await newPage(page, ann)
    const other = await openPageAs(browser, bea, path)
    await typeAtEnd(other.page, 'Kept text.')
    await expect(body(page)).toContainText('Kept text.')
    await other.page.setViewportSize(PHONE)

    await button(other.page, 'Write the locked part').click()
    await expect(lostWork(other.page)).toContainText('The server did not accept your changes.')
    await expect(body(other.page)).toHaveAttribute('contenteditable', 'false')
    await expect(statusOf(other.page)).toHaveText('')
    const card = await layoutSizeOf(lostWork(other.page))
    expect(card.width).toBeLessThanOrEqual(PHONE.width)
    await expect(button(other.page, 'Open again')).toBeInViewport({ ratio: 1 })

    // With no copy, "Open again" asks first
    await button(other.page, 'Open again').click()
    await expect(other.page.getByText('Your changes that are not saved are removed.')).toBeVisible()
    await button(other.page, 'Cancel').click()
    expect((await saveCopy(other.page)).text).toBe('Kept text.')
    await button(other.page, 'Open again').click()

    await expect(lostWork(other.page)).toHaveCount(0)
    // The editor is on the new document: what it writes arrives
    await canType(other.page)
    await expect(body(other.page)).toContainText('Kept text.')
    await typeAtEnd(other.page, ' And more.')
    await expect(body(page)).toContainText('Kept text. And more.')
    await other.context.close()
})

// A server of its own: the test moves its clock past the delay of the derived text
test('the server stores the text of the document', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const ann = await newMemberOf(server)
    const path = await newPage(page, ann, `${server.url}${LIST}`)
    await typeAtEnd(page, 'Stored text.')
    // The server has all the text when another tab shows it. The empty status does not prove that
    const second = await page.context().newPage()
    // full load: a new tab has no state of the first one, so its text comes from the server
    await second.goto(`${server.url}${path}`)
    await expect(body(second)).toContainText('Stored text.')
    await second.close()
    await openSettings(page)
    await page.goBack()
    await expect(body(page)).toContainText('Stored text.')

    const id = path.split('/').at(-1) ?? ''
    // Once, past the delay of the derived text. A longer delay must make this red
    await server.clock.advance(11_000)
    await expect
        .poll(async () => (await server.records.get('livestub/pages', id))?.body_text)
        .toBe('Stored text.')
    await page.getByRole('button', { name: 'Read the stored text', exact: true }).click()
    await expect(page.getByTestId('live-stored')).toHaveText('Stored text.')
})
