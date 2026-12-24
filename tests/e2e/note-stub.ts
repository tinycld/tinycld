// The page of the fixture package `notestub`: its notes have an owner, and the access to the package guards them.
import type { Page } from '@playwright/test'
import { expect } from './harness/test'
import { navigateToPackage } from './helpers'

/** The person who has a note with this title cannot leave with no new owner. */
export const ONLY_KEY = 'The only key'

export const notesOf = (page: Page) => page.getByTestId('notestub-note')

export async function typeNote(page: Page, title: string): Promise<void> {
    const field = page.getByRole('textbox', { name: 'New note', exact: true })
    await field.fill(title)
    await field.press('Enter')
}

/** Opens the package and adds the notes. The field is empty again only when the server took the note. */
export async function addNotes(page: Page, titles: string[]): Promise<void> {
    await navigateToPackage(page, 'notestub')
    for (const title of titles) {
        await typeNote(page, title)
        await expect(page.getByRole('textbox', { name: 'New note', exact: true })).toHaveValue('')
    }
    await expect(notesOf(page)).toHaveCount(titles.length)
}
