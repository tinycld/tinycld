// The page of the fixture package `notestub`: its notes have an owner, and the access to the package guards them.
import type { Page } from '@playwright/test'
import { expect } from './harness/test'
import { navigateToPackage } from './helpers'

/** The person who has a note with this title cannot leave with no new owner. */
export const ONLY_KEY = 'The only key'

export const notesOf = (page: Page) => page.getByTestId('notestub-note')

const noteField = (page: Page) => page.getByRole('textbox', { name: 'New note', exact: true })

/** Sends a note, and does not wait for the answer. For a note that the server refuses. */
export async function typeNote(page: Page, title: string): Promise<void> {
    await noteField(page).fill(title)
    await noteField(page).press('Enter')
}

/**
 * Adds a note in the open package, and waits until the server has it. The row shows before that, and a page that closes
 * then can take the note with it. The field is empty again only after the answer.
 */
export async function addNote(page: Page, title: string): Promise<void> {
    await typeNote(page, title)
    await expect(noteField(page)).toHaveValue('')
}

/**
 * Opens the package, and asks for a notification that opens the page About. The server makes the row, and the message at
 * the edge of the page does not wait for it.
 */
export async function askForNotification(page: Page): Promise<void> {
    await navigateToPackage(page, 'notestub')
    await page.getByTestId('notestub-ready').click()
}

/** Opens the package and adds the notes. */
export async function addNotes(page: Page, titles: string[]): Promise<void> {
    await navigateToPackage(page, 'notestub')
    for (const title of titles) await addNote(page, title)
    await expect(notesOf(page)).toHaveCount(titles.length)
}
