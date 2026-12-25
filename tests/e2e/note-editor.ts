// The page of one note in the fixture package `notestub`: its two editors and what is around them.
import type { Page } from '@playwright/test'
import type { NewMember } from './harness/accounts'
import { expect } from './harness/test'
import { loginAs } from './helpers'
import { addNotes, notesOf } from './note-stub'

export const bodyOf = (page: Page) => page.getByTestId('note-body')
export const replyOf = (page: Page) => page.getByTestId('note-second')
export const storedOf = (page: Page) => page.getByTestId('note-stored')
export const bodyField = (page: Page) => page.getByRole('textbox', { name: 'Body', exact: true })
export const replyField = (page: Page) => page.getByRole('textbox', { name: 'Reply', exact: true })

/** Signs in, makes a note and opens its page. It gives the path of the page. */
export async function openNote(page: Page, { email, password }: NewMember): Promise<string> {
    await loginAs(page, email, password)
    await addNotes(page, ['Plan'])
    const id = await notesOf(page).getAttribute('id')
    await page.getByTestId(`note-open-${id}`).click()
    await expect(page.getByTestId('note-page')).toBeVisible()
    return `/a/notestub/${id}`
}

/** Starts the edit of the body, and waits until the editor takes keys. */
export async function editBody(page: Page): Promise<void> {
    await page.getByTestId('note-body-read').click()
    await expect(bodyField(page)).toBeFocused()
}

/** Writes the body and saves it. It waits until the server has it. */
export async function writeBody(page: Page, saves: string[], text: string): Promise<void> {
    await editBody(page)
    await page.keyboard.type(text)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(bodyField(page)).toHaveCount(0)
    await saved(saves, text)
}

/** Waits until the server accepted a write with this text. `saves` is of `watchSaves`. */
export const saved = (saves: string[], text: string) =>
    expect.poll(() => saves.some(save => save.includes(text))).toBe(true)
