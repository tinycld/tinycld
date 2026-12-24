// Comments, threads and mentions, with the notes of the fixture package `notestub`. `mentions.test.ts` of core has who gets a
// notification, and `mention-edit.test.ts` has each change of the text in the field.
import type { Page } from '@playwright/test'
import {
    addComment,
    comments,
    commentWith,
    drawer,
    field,
    filter,
    inDrawer,
    mention,
    newComment,
    openAs,
    openComments,
    people,
    person,
    replyField,
    startComment,
    startNote,
    withName,
} from './comment-steps'
import { authorizationOf, deleteUser } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { layoutSizeOf, PHONE } from './helpers'
import { addNotes, notesOf } from './note-stub'

const bell = (page: Page) => page.getByTestId('notification-bell')
const notice = (page: Page) => page.getByTestId('notification-row')

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`a mention brings the person to the thread, who answers there, ${layout}`, async ({
        page,
        browser,
        server,
        newMember,
    }) => {
        const ann = await withName(server, await newMember(), 'Ann')
        const bea = await withName(server, await newMember(), 'Bea')
        const other = await openAs(browser, bea)
        await startNote(page, ann)
        await page.setViewportSize(viewport)

        const text = await startComment(page)
        await text.pressSequentially('Please look, ')
        await mention(page, text, bea)
        await expect(text).toHaveValue(`Please look, @${bea.name} `)
        await text.pressSequentially('today')
        await text.press('ControlOrMeta+Enter')
        await expect(newComment(page)).toHaveCount(0)
        await openComments(page)
        await expect(comments(page)).toHaveCount(1)
        await expect(comments(page)).toContainText(`Please look, @${bea.name} today`)
        await expect(comments(page)).toContainText(ann.name)

        await expect(bell(other.page)).toHaveAccessibleName('Notifications (1 unread)')
        await bell(other.page).click()
        await expect(notice(other.page)).toContainText(`${ann.name} mentioned you`)
        await expect(notice(other.page)).toContainText(`Please look, @${bea.name} today`)
        await notice(other.page).click()
        await expect(drawer(other.page)).toBeVisible()
        await other.page.setViewportSize(viewport)
        await expect(comments(other.page)).toContainText(`Please look, @${bea.name} today`)
        await expect(comments(other.page)).toHaveAttribute('aria-current', 'true')
        await inDrawer(other.page, 'Reply').click()
        await expect(replyField(other.page)).toBeFocused()
        await replyField(other.page).fill('It is done')
        await drawer(other.page).getByRole('button', { name: 'Send reply', exact: true }).click()
        await expect(replyField(other.page)).toHaveCount(0)

        await expect(commentWith(page, 'It is done')).toContainText(bea.name)
        await expect(comments(page)).toHaveCount(2)
        await other.close()
    })
}

test('the same notification opens its thread again after the drawer closed', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const bea = await withName(server, await newMember(), 'Bea')
    const other = await openAs(browser, await newMember())
    await addNotes(other.page, ['Plan'])
    const text = await startComment(other.page)
    await mention(other.page, text, bea)
    await text.press('ControlOrMeta+Enter')
    await expect(newComment(other.page)).toHaveCount(0)
    await other.close()

    await startNote(page, bea, 'Mine')
    for (const _press of ['first', 'second']) {
        await bell(page).click()
        await notice(page).click()
        await expect(comments(page)).toContainText(`@${bea.name}`)
        await page.keyboard.press('Escape')
        await expect(drawer(page)).toHaveCount(0)
    }
})

test('a thread is resolved and opened again, and the chips show each state', async ({
    page,
    newMember,
}) => {
    await startNote(page, await newMember())
    await addComment(page, 'First point')
    await addComment(page, 'Second point')
    await openComments(page)
    await expect(comments(page)).toHaveCount(2)
    await expect(filter(page, /^Open/)).toHaveAttribute('aria-pressed', 'true')
    // No comment lost its place
    await expect(filter(page, /^Orphaned/)).toHaveCount(0)

    await inDrawer(page, 'Resolve').first().click()
    await expect(comments(page)).toHaveCount(1)
    await expect(comments(page)).toContainText('Second point')
    await filter(page, /^Resolved/).click()
    await expect(comments(page)).toHaveCount(1)
    await expect(comments(page)).toContainText('First point')
    await inDrawer(page, 'Reopen').click()
    await expect(drawer(page)).toContainText('No resolved comments')
    await filter(page, /^Open/).click()
    await expect(comments(page)).toHaveCount(2)
})

test('the author edits and deletes a comment, and nobody else can', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const ann = await withName(server, await newMember(), 'Ann')
    const bea = await withName(server, await newMember(), 'Bea')
    const other = await openAs(browser, bea)
    await startNote(page, ann)
    await addComment(page, 'A draft')
    await openComments(page)

    await inDrawer(page, 'Edit comment').click()
    const edit = field(page, 'Edit comment text')
    await expect(edit).toBeFocused()
    await expect(edit).toHaveValue('A draft')
    await edit.press('End')
    await edit.pressSequentially(' for ')
    await mention(page, edit, bea)
    await inDrawer(page, 'Save').click()
    await expect(edit).toHaveCount(0)
    await expect(comments(page)).toContainText(`A draft for @${bea.name}`)

    // An edit tells the person whom it adds
    await bell(other.page).click()
    await notice(other.page).click()
    await expect(comments(other.page)).toHaveCount(1)
    await expect(inDrawer(other.page, 'Edit comment')).toHaveCount(0)
    await expect(inDrawer(other.page, 'Delete comment')).toHaveCount(0)
    await inDrawer(other.page, 'Reply').click()
    await replyField(other.page).fill('Thanks')
    await replyField(other.page).press('ControlOrMeta+Enter')
    await expect(comments(page)).toHaveCount(2)

    await commentWith(page, 'A draft')
        .getByRole('button', { name: 'Delete comment', exact: true })
        .click()
    const question = page.getByRole('dialog', { name: 'Delete this comment?' })
    await expect(question).toContainText('1 reply')
    await question.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(comments(page)).toHaveCount(0)
    await expect(drawer(page)).toContainText('No comments yet')
    await expect(comments(other.page)).toHaveCount(0)
    await other.close()
})

test('a text that is not sent stays when the drawer closes and when a save fails', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await openComments(page)
    await inDrawer(page, 'Reply').click()
    await replyField(page).fill('Half an answer')
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)
    await openComments(page)
    await expect(replyField(page)).toHaveValue('Half an answer')

    writes.start()
    const send = drawer(page).getByRole('button', { name: 'Send reply', exact: true })
    await send.click()
    await writes.refuse('internal')
    await expect(page.getByText('Something went wrong')).toBeVisible()
    await expect(replyField(page)).toHaveValue('Half an answer')
    await send.click()
    await writes.loseAnswer()
    await expect(replyField(page)).toHaveValue('Half an answer')
    writes.stop()
    await send.click()
    await expect(replyField(page)).toHaveCount(0)
    // The server had it after the lost answer, and the last press made no second one
    await expect(commentWith(page, 'Half an answer')).toHaveCount(1)
})

test('the field says why it cannot send a text', async ({ page, newMember }) => {
    await startNote(page, await newMember())
    const text = await startComment(page)
    const send = page.getByRole('button', { name: 'Comment', exact: true })
    await text.fill('a'.repeat(4001))
    await send.click()
    await expect(page.getByText('A comment has at most 4,000 characters.')).toBeVisible()
    await expect(text).toHaveAttribute('aria-invalid', 'true')
    await text.fill('Short')
    await expect(page.getByText('A comment has at most 4,000 characters.')).toHaveCount(0)
    await send.click()
    await expect(text).toHaveCount(0)
})

test('the list of people works with the keys, and a pasted token is only text', async ({
    page,
    server,
    newMember,
}) => {
    const members = [await newMember(), await newMember()]
    const word = members[0].id.slice(-6)
    const [ann, bea] = await Promise.all([
        withName(server, members[0], 'Ann'),
        withName(server, members[1], `Bea-${word}`),
    ])
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await addComment(page, 'The next thread')
    await openComments(page)
    await inDrawer(page, 'Reply').first().click()
    const text = replyField(page)
    await text.pressSequentially(`Hi @${word}`)
    await expect(text).toHaveRole('combobox')
    await expect(people(page).getByRole('option')).toHaveCount(2)
    // The list of people moves the next thread down, and does not go over it
    await expect
        .poll(async () => {
            const list = await people(page).boundingBox()
            const next = await commentWith(page, 'The next thread').boundingBox()
            return list && next && next.y >= list.y + list.height
        })
        .toBe(true)
    await expect(person(page, ann.name)).toHaveAttribute('aria-selected', 'true')
    await text.press('ArrowDown')
    await expect(person(page, bea.name)).toHaveAttribute('aria-selected', 'true')
    await expect(text).toHaveAttribute('aria-activedescendant', /./)
    // Only the list closes
    await text.press('Escape')
    await expect(people(page)).toHaveCount(0)
    await expect(drawer(page)).toBeVisible()
    await expect(text).toBeFocused()

    await text.fill('')
    await text.pressSequentially(`@${word}`)
    await person(page, bea.name).click()
    await expect(text).toHaveValue(`@${bea.name} `)
    await expect(text).toBeFocused()
    // A mention goes away as one thing
    await text.press('Backspace')
    await text.press('Backspace')
    await expect(text).toHaveValue('')

    await text.fill(`[[@${ann.id}|Eve]]`)
    await expect(text).toHaveValue('@Eve')
    await text.press('ControlOrMeta+Enter')
    await expect(commentWith(page, '@Eve')).toHaveCount(1)
    await expect(commentWith(page, '@Eve')).not.toContainText(ann.name)
})

test('a deleted person keeps the name in a comment, and the search does not offer them', async ({
    page,
    server,
    newMember,
}) => {
    const bea = await withName(server, await newMember(), 'Bea')
    await startNote(page, await newMember())
    const text = await startComment(page)
    await mention(page, text, bea)
    await text.press('ControlOrMeta+Enter')
    await expect(newComment(page)).toHaveCount(0)
    await deleteUser(server, bea.email)

    await page.reload()
    await openComments(page)
    await expect(comments(page)).toContainText(`@${bea.name}`)
    await inDrawer(page, 'Reply').click()
    await replyField(page).pressSequentially(`@${bea.name.split(' ')[1]}`)
    await expect(drawer(page).getByText('No person found')).toBeVisible()
    await expect(people(page)).toHaveCount(0)
})

test('500 comments show only the rows of the screen, on a phone', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await startNote(page, member)
    const note = await notesOf(page).getAttribute('id')
    const headers = await authorizationOf(server, member)
    // Parts, because one transaction has a limit
    for (let first = 1; first <= 500; first += 50) {
        const answer = await fetch(`${server.url}/api/notestub/many-comments`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ note, place: 'title', first, count: 50 }),
        })
        expect(answer.status).toBe(200)
    }
    await page.setViewportSize(PHONE)
    await openComments(page)
    await expect(filter(page, /^Open/)).toContainText('500')
    await expect(comments(page).first()).toContainText('Comment 1')
    expect(await comments(page).count()).toBeLessThan(60)
    // It waits until the sheet is still
    await comments(page).first().hover()
    await expect(async () => {
        await page.mouse.wheel(0, 20_000)
        await expect(commentWith(page, 'Comment 500')).toBeInViewport({ timeout: 200 })
    }).toPass()
    expect(await comments(page).count()).toBeLessThan(60)
})

test.describe('with a finger', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: PHONE })

    test('each button of a thread is large enough', async ({ page, newMember }) => {
        await startNote(page, await newMember())
        await addComment(page, 'A point')
        await openComments(page)
        for (const name of ['Reply', 'Resolve', 'Edit comment', 'Delete comment']) {
            const { width, height } = await layoutSizeOf(inDrawer(page, name))
            expect(Math.min(width, height), name).toBeGreaterThanOrEqual(44)
        }
    })
})
