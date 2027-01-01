// The fixture package `termsstub`, which has terms. Its seed says in which environments the owner decided already. An
// acceptance is final, so a test that decides takes a server of its own with `startSecondServer`.
import type { Page } from '@playwright/test'
import { openSettingsItem } from './helpers'

export const TERMS_STUB = {
    name: 'termsstub',
    label: 'Terms Stub',
    version: '1',
    sentence: 'You agree to feed the stub once a day.',
    path: '/a/termsstub',
    settingsPath: '/a/settings/termsstub/general',
    settingsLink: 'settings-org-termsstub-general',
    helpTopic: 'Terms stub topic',
} as const

/** What the package draws. None of it may mount while the package is closed, also not for a moment. */
export const STUB_PARTS = [
    'termsstub-landing',
    'termsstub-input',
    'termsstub-sidebar',
    'termsstub-settings-panel',
    'termsstub-slot-item',
]

export const stubNav = (page: Page) => page.getByTestId('nav-termsstub')
export const stubLanding = (page: Page) => page.getByTestId('termsstub-landing')
export const termsReview = (page: Page) => page.getByTestId('pkg-terms-review')
export const termsWaiting = (page: Page) => page.getByTestId('pkg-terms-waiting')
/** Settings → App terms. */
export const termsList = (page: Page) => page.getByTestId('settings-package-terms')
export const stubState = (page: Page) => page.getByTestId('pkg-terms-state-termsstub')
/** The row of the list. It opens the dialog. */
export const stubTerms = (page: Page) => page.getByTestId('pkg-terms-open-termsstub')
export const termsDialog = (page: Page) => page.getByTestId('pkg-terms-dialog')

/** The search of the app, and what it shows of the package. The server gives the row for each search. */
export const searchField = (page: Page) =>
    page.getByRole('combobox', { name: 'Search across packages' })
export const stubChip = (page: Page) => page.getByTestId('search-chip-termsstub')
export const searchRows = (page: Page) =>
    page.getByRole('dialog', { name: 'Search', exact: true }).getByRole('option')

export const openTermsList = (page: Page) => openSettingsItem(page, 'App terms')

/** Records each test id that the page draws, from its first paint on. Call it before the page loads. */
export async function recordTestIds(page: Page): Promise<() => Promise<string[]>> {
    await page.addInitScript(() => {
        const seen = new Set<string>()
        Object.assign(window, { seenTestIds: seen })
        const look = () => {
            for (const element of document.querySelectorAll('[data-testid]')) {
                seen.add(element.getAttribute('data-testid') ?? '')
            }
        }
        new MutationObserver(look).observe(document, {
            childList: true,
            subtree: true,
            attributeFilter: ['data-testid'],
        })
    })
    return () =>
        page.evaluate(() => [...(window as unknown as { seenTestIds: Set<string> }).seenTestIds])
}
