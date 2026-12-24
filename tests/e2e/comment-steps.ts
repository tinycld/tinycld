// The comments of a note in the fixture package `notestub`: the steps on its page and in the drawer.
import type { Browser, Locator, Page } from '@playwright/test'
import { type NewMember, renameElsewhere } from './harness/accounts'
import { expect, type TestServer } from './harness/test'
import { loginAs } from './helpers'
import { addNotes } from './note-stub'

export interface NamedMember extends NewMember {
    name: string
}

/** Gives a member a name that no other user of the worker's server has, so a search finds only this one. */
export async function withName(
    server: TestServer,
    member: NewMember,
    first: string
): Promise<NamedMember> {
    const name = `${first} ${member.id.slice(-6)}`
    await renameElsewhere(server, member, name)
    return { ...member, name }
}

/** A browser of its own, signed in as `member`. */
export async function openAs(browser: Browser, { email, password }: NewMember) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, email, password)
    return { page, close: () => context.close() }
}

export const drawer = (page: Page) => page.getByRole('dialog', { name: 'Comments', exact: true })
/** Each comment in the drawer that is on the screen. */
export const comments = (page: Page) => drawer(page).getByTestId('comment')
export const commentWith = (page: Page, text: string) => comments(page).filter({ hasText: text })
export const inDrawer = (page: Page, name: string) =>
    drawer(page).getByRole('button', { name, exact: true })
export const filter = (page: Page, name: RegExp) => drawer(page).getByRole('button', { name })

export const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
export const newComment = (page: Page) => field(page, 'New comment')
/** The buttons of a thread have the name of its author. */
export const threadButton = (page: Page, action: 'Reply to' | 'Resolve' | 'Reopen') =>
    drawer(page).getByRole('button', { name: new RegExp(`^${action} `) })
/** The buttons of a comment have the name of its author. */
export const ownButton = (place: Locator, action: 'Edit' | 'Delete') =>
    place.getByRole('button', { name: new RegExp(`^${action} comment by `) })
/** Only a text field, because the button of a reply has the same name. */
export const replyField = (page: Page) =>
    drawer(page)
        .getByLabel(/^Reply to /)
        .and(page.locator('textarea'))
export const people = (page: Page) => page.getByRole('listbox', { name: 'People', exact: true })
export const person = (page: Page, name: string) => people(page).getByRole('option', { name })

/** Signs in on `page`, and makes a note of the user. */
export async function startNote(page: Page, { email, password }: NewMember, title = 'Plan') {
    await loginAs(page, email, password)
    await addNotes(page, [title])
}

export async function startComment(page: Page, title = 'Plan'): Promise<Locator> {
    await page.getByRole('button', { name: `Comment on ${title}`, exact: true }).click()
    await expect(newComment(page)).toBeFocused()
    return newComment(page)
}

/** Writes a comment on the note and waits until the server has it: only then the field goes away. */
export async function addComment(page: Page, text: string, title = 'Plan'): Promise<void> {
    await (await startComment(page, title)).fill(text)
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    await expect(newComment(page)).toHaveCount(0)
}

export async function openComments(page: Page, title = 'Plan'): Promise<void> {
    await page.getByRole('button', { name: `Show comments of ${title}`, exact: true }).click()
    await expect(drawer(page)).toBeVisible()
}

/** Types `@` and the first name after the text of the field, and takes the person. */
export async function mention(page: Page, target: Locator, { name }: NamedMember): Promise<void> {
    // The keys of a user, because `fill` moves no caret on the way
    await target.pressSequentially(`@${name.split(' ')[1]}`)
    await expect(person(page, name)).toHaveAttribute('aria-selected', 'true')
    await target.press('Enter')
    await expect(people(page)).toHaveCount(0)
}
