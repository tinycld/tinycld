// Comments, threads and mentions, with the notes of the fixture package `notestub`. `mentions.test.ts` of core has who gets a
// notification, and `mention-edit.test.ts` has each change of the text in the field.
import type { Browser, Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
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
    ownButton,
    people,
    person,
    replyField,
    startComment,
    startNote,
    threadButton,
    withName,
} from './comment-steps'
import { authorizationOf, deleteUser, type NewMember, renameElsewhere } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { layoutSizeOf, navigateToPackage, openSettings, PHONE } from './helpers'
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
        await inDrawer(other.page, `Reply to ${ann.name}`).click()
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

    await threadButton(page, 'Resolve').first().click()
    await expect(comments(page)).toHaveCount(1)
    await expect(comments(page)).toContainText('Second point')
    // The button that had the focus went away with its thread
    await expect(filter(page, /^Open/)).toBeFocused()
    await filter(page, /^Resolved/).click()
    await expect(comments(page)).toHaveCount(1)
    await expect(comments(page)).toContainText('First point')
    await threadButton(page, 'Reopen').click()
    await expect(drawer(page)).toContainText('No resolved comments')
    await expect(filter(page, /^Resolved/)).toBeFocused()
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

    await inDrawer(page, `Edit comment by ${ann.name}`).click()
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
    await expect(ownButton(drawer(other.page), 'Edit')).toHaveCount(0)
    await expect(ownButton(drawer(other.page), 'Delete')).toHaveCount(0)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('Thanks')
    await replyField(other.page).press('ControlOrMeta+Enter')
    await expect(comments(page)).toHaveCount(2)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('One more thing')

    await commentWith(page, 'A draft')
        .getByRole('button', { name: `Delete comment by ${ann.name}`, exact: true })
        .click()
    const question = page.getByRole('dialog', { name: 'Delete this comment?' })
    await expect(question).toContainText('1 reply')
    await question.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(comments(page)).toHaveCount(0)
    await expect(drawer(page)).toContainText('No comments yet')
    await expect(comments(other.page)).toHaveCount(0)

    // The other person did not send this text yet
    const lost = other.page.getByTestId('lost-reply')
    await expect(lost).toContainText('This thread was deleted')
    await expect(lost).toContainText('One more thing')
    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    // The notification of the mention went away with the comment
    await bell(other.page).click()
    await expect(other.page.getByText('No notifications')).toBeVisible()
    await other.close()
})

test('a reply to a deleted thread stays until the user discards it', async ({
    page,
    browser,
    newMember,
}) => {
    // The same person in two browsers, because the page has only the own notes
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openAs(browser, ann)
    await navigateToPackage(other.page, 'notestub')
    await openComments(other.page)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('Half an answer')
    await openComments(page)
    await ownButton(drawer(page), 'Delete').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()

    const lost = other.page.getByTestId('lost-reply')
    await expect(lost).toContainText('Half an answer')
    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    await openComments(other.page)
    await expect(lost).toContainText('Half an answer')
    await lost.getByRole('button', { name: 'Discard reply', exact: true }).click()
    await expect(lost).toHaveCount(0)
    await expect(filter(other.page, /^Open/)).toBeFocused()
    await other.close()
})

/** The same person in a second browser, at the comments of the note. */
async function openSecond(browser: Browser, member: NewMember) {
    const other = await openAs(browser, member)
    await navigateToPackage(other.page, 'notestub')
    await openComments(other.page)
    return other
}

async function deleteThread(page: Page) {
    await ownButton(drawer(page), 'Delete').first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(comments(page)).toHaveCount(0)
}

test('a change to a comment stays when another browser deletes the thread', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openSecond(browser, ann)
    await ownButton(drawer(other.page), 'Edit').click()
    await field(other.page, 'Edit comment text').fill('A better point')
    await openComments(page)
    await deleteThread(page)

    const lost = other.page.getByTestId('lost-edit')
    await expect(lost).toContainText('This comment was deleted')
    await expect(lost).toContainText('A better point')
    await lost.getByRole('button', { name: 'Discard change', exact: true }).click()
    await expect(lost).toHaveCount(0)
    await other.close()
})

test('a reply stays when its thread is deleted while the person is elsewhere, on a phone', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openSecond(browser, ann)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('Half an answer')
    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    // The page of the notes goes away, and with it what the drawer knew
    await openSettings(other.page)
    await expect(notesOf(other.page)).toHaveCount(0)

    await openComments(page)
    await deleteThread(page)

    await other.page.goBack()
    await other.page.setViewportSize(PHONE)
    await openComments(other.page)
    await expect(other.page.getByTestId('lost-reply')).toContainText('Half an answer')
    await other.close()
})

test('each of three long kept texts can be reached on a phone', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    for (const text of ['One', 'Two', 'Three', 'This one stays']) await addComment(page, text)
    const other = await openSecond(browser, ann)
    for (const index of [0, 1, 2]) {
        await threadButton(other.page, 'Reply to').first().click()
        await replyField(other.page).nth(index).fill(`Long answer ${index}\n`.repeat(30))
    }
    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    await other.page.setViewportSize(PHONE)
    await openComments(page)
    for (const left of [3, 2, 1]) {
        await ownButton(drawer(page), 'Delete').first().click()
        await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(comments(page)).toHaveCount(left)
    }

    await openComments(other.page)
    const lost = other.page.getByTestId('lost-reply')
    await expect(lost).toHaveCount(3)
    // The list keeps its place under them
    await expect(comments(other.page)).toBeInViewport()
    await lost.first().getByRole('alert').hover()
    for (const index of [0, 1, 2]) {
        const discard = lost.nth(index).getByRole('button', { name: 'Discard reply', exact: true })
        // By the wheel, as a person does it: a click of the test also scrolls a box that a person cannot scroll
        await expect(async () => {
            // Less than the box is high, so no step passes the button
            await other.page.mouse.wheel(0, 150)
            await expect(discard).toBeInViewport({ ratio: 1, timeout: 100 })
        }).toPass()
    }
    await lost.last().getByRole('button', { name: 'Discard reply', exact: true }).click()
    await expect(lost).toHaveCount(2)
    await other.close()
})

test('a thread that another browser resolves stays while its field is open', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openSecond(browser, ann)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('Half an ')
    await openComments(page)
    await threadButton(page, 'Resolve').click()

    await expect(threadButton(other.page, 'Reopen')).toBeVisible()
    await replyField(other.page).press('End')
    await replyField(other.page).pressSequentially('answer')
    await expect(replyField(other.page)).toHaveValue('Half an answer')
    // Also after the drawer was closed
    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    await openComments(other.page)
    await expect(replyField(other.page)).toHaveValue('Half an answer')
    // It counts where it shows, and only there
    await expect(filter(other.page, /^Open/)).toHaveText('Open 1')
    await expect(filter(other.page, /^Resolved/)).toHaveText('Resolved 0')

    await inDrawer(other.page, 'Cancel').click()
    await expect(comments(other.page)).toHaveCount(0)
    await expect(filter(other.page, /^Open/)).toHaveAttribute('aria-pressed', 'true')
    await other.close()
})

test('a reply to a kept resolved thread leaves the focus in the drawer', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openSecond(browser, ann)
    await threadButton(other.page, 'Reply to').click()
    await replyField(other.page).fill('Too late')
    await openComments(page)
    await threadButton(page, 'Resolve').click()
    await expect(threadButton(other.page, 'Reopen')).toBeVisible()

    await replyField(other.page).press('ControlOrMeta+Enter')
    // The thread goes to its chip, and the field with it
    await expect(comments(other.page)).toHaveCount(0)
    await expect(filter(other.page, /^Open/)).toBeFocused()
    await other.close()
})

test('a field with no text does not keep a resolved thread after the drawer closed', async ({
    page,
    browser,
    newMember,
}) => {
    const ann = await newMember()
    await startNote(page, ann)
    await addComment(page, 'A point')
    const other = await openSecond(browser, ann)
    await threadButton(other.page, 'Reply to').click()
    await openComments(page)
    await threadButton(page, 'Resolve').click()
    // The field is there while the drawer is open
    await expect(threadButton(other.page, 'Reopen')).toBeVisible()
    await expect(replyField(other.page)).toBeVisible()

    await other.page.keyboard.press('Escape')
    await expect(drawer(other.page)).toHaveCount(0)
    await openComments(other.page)
    await expect(filter(other.page, /^Open/)).toHaveText('Open 0')
    await expect(filter(other.page, /^Resolved/)).toHaveText('Resolved 1')
    await expect(comments(other.page)).toHaveCount(0)
    await other.close()
})

test('a text stays while the person cannot write, and its field comes back', async ({
    page,
    newMember,
}) => {
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await openComments(page)
    await threadButton(page, 'Reply to').click()
    await replyField(page).fill('Half an answer')
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Only read comments', exact: true }).click()
    await openComments(page)
    const lost = page.getByTestId('lost-reply')
    await expect(lost).toContainText('You cannot write comments here now')
    await expect(lost).toContainText('Half an answer')
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Write comments', exact: true }).click()
    await openComments(page)
    await expect(lost).toHaveCount(0)
    await expect(replyField(page)).toHaveValue('Half an answer')
})

test('a person who can only read has no button that changes a comment', async ({
    page,
    newMember,
}) => {
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await openComments(page)
    const buttons = [
        threadButton(page, 'Reply to'),
        threadButton(page, 'Resolve'),
        ownButton(drawer(page), 'Edit'),
        ownButton(drawer(page), 'Delete'),
    ]
    for (const button of buttons) await expect(button).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Only read comments', exact: true }).click()
    await openComments(page)
    await expect(comments(page)).toContainText('A point')
    for (const button of buttons) await expect(button).toHaveCount(0)
    await expect(filter(page, /^Resolved/)).toBeVisible()
})

test('comments that did not load say so, and load after another try', async ({
    page,
    newMember,
}) => {
    let isRefused = false
    await changeAnswers(page, {
        // No rule of the server refuses this read
        refuse: ({ t, collection }) =>
            isRefused && t === 'sub' && collection === 'notestub/comments'
                ? 'forbidden'
                : undefined,
    })
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    isRefused = true
    await openComments(page)
    const failure = page.getByTestId('comments-failure')
    await expect(failure).toContainText('The comments did not load.')
    await expect(drawer(page)).not.toContainText('No comments yet')

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(comments(page)).toContainText('A point')
    await expect(failure).toHaveCount(0)
})

test('two replies at one time keep their own texts', async ({ page, newMember }) => {
    await startNote(page, await newMember())
    await addComment(page, 'First point')
    await addComment(page, 'Second point')
    await openComments(page)
    await threadButton(page, 'Reply to').first().click()
    await replyField(page).fill('To the first')
    await threadButton(page, 'Reply to').click()
    await expect(replyField(page)).toHaveCount(2)
    await expect(replyField(page).last()).toBeFocused()
    await replyField(page).last().fill('To the second')
    await replyField(page).first().press('ControlOrMeta+Enter')
    await expect(replyField(page)).toHaveCount(1)
    await expect(replyField(page)).toHaveValue('To the second')
    await expect(commentWith(page, 'To the first')).toHaveCount(1)
    await replyField(page).press('ControlOrMeta+Enter')
    await expect(replyField(page)).toHaveCount(0)
    await expect(comments(page)).toHaveText([/First/, /To the first/, /Second/, /To the second/])
})

test('a user who leaves during a save finds the text locked, and it goes away after the answer', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await openComments(page)
    await threadButton(page, 'Reply to').click()
    await replyField(page).fill('An answer')
    writes.start()
    await replyField(page).press('ControlOrMeta+Enter')
    await writes.arrived()
    await expect(replyField(page)).not.toBeEditable()
    await page.keyboard.press('Escape')
    await expect(drawer(page)).toHaveCount(0)
    await openComments(page)
    await expect(replyField(page)).toHaveValue('An answer')
    await expect(replyField(page)).not.toBeEditable()
    await expect(
        drawer(page).getByRole('button', { name: 'Send reply', exact: true })
    ).toBeDisabled()
    await writes.accept()
    await expect(replyField(page)).toHaveCount(0)
    expect(writes.count()).toBe(1)
    await expect(commentWith(page, 'An answer')).toHaveCount(1)
})

test('a text that is not sent stays when the drawer closes and when a save fails', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    await startNote(page, await newMember())
    await addComment(page, 'A point')
    await openComments(page)
    await threadButton(page, 'Reply to').click()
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

test('a Markdown comment shows the name of now', async ({ page, server, newMember }) => {
    const bea = await withName(server, await newMember(), 'Bea')
    await startNote(page, await newMember())
    const text = await startComment(page)
    await text.pressSequentially('**Look here** ')
    await mention(page, text, bea)
    await text.press('ControlOrMeta+Enter')
    await expect(newComment(page)).toHaveCount(0)
    await page
        .getByRole('button', { name: 'Show comments of Plan as Markdown', exact: true })
        .click()
    const shown = page.getByTestId('markdown-comments')
    await expect(shown).toContainText(`Look here @${bea.name}`)
    await expect(shown).not.toContainText('*')

    // The marks in a name stay text
    const name = `*Bea* [x](https://evil.test) ${bea.id.slice(-6)}`
    await renameElsewhere(server, bea, name)
    await expect(shown).toContainText(`Look here @${name}`)
    await expect(shown.getByRole('link')).toHaveCount(0)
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
    await threadButton(page, 'Reply to').first().click()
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
    await threadButton(page, 'Reply to').click()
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
    // raw write: 500 comments, and a screen makes one at a time. The route of `notestub` makes them as the member
    for (let first = 1; first <= 500; first += 20) {
        const answer = await fetch(`${server.url}/api/notestub/many-comments`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ note, place: 'title', first, count: 20 }),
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
    // A list that jumps back after the wheel must make this red
    await expect(commentWith(page, 'Comment 500')).toBeInViewport()
    expect(await comments(page).count()).toBeLessThan(60)
})

test.describe('with a finger', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: PHONE })

    test('each button of a thread is large enough', async ({ page, newMember }) => {
        await startNote(page, await newMember())
        await addComment(page, 'A point')
        await openComments(page)
        for (const button of [
            threadButton(page, 'Reply to'),
            threadButton(page, 'Resolve'),
            ownButton(drawer(page), 'Edit'),
            ownButton(drawer(page), 'Delete'),
        ]) {
            const { width, height } = await layoutSizeOf(button)
            expect(Math.min(width, height), String(button)).toBeGreaterThanOrEqual(44)
        }
    })
})
