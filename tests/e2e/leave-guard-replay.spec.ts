// The fixture package `shortcutstub` has a navigator at `guard` whose editor has `useLeaveGuard`. The button "Leave" of
// the editor goes to the first page of the package, which is a page of the navigator above. "Discard" must make that move
// as it was held. A phone runs the same code.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, navigateToPackage } from './helpers'

const landing = (page: Page) => page.getByTestId('shortcutstub-landing')
const editor = (page: Page) => page.getByTestId('stub-guard-editor')
const draft = (page: Page) => page.getByTestId('stub-guard-input')
const discard = (page: Page) => page.getByTestId('stub-leave-discard')

async function openEditor(page: Page) {
    await login(page)
    await navigateToPackage(page, 'shortcutstub', { waitFor: landing(page) })
    await page.getByTestId('stub-open-guard').click()
    await page.getByTestId('stub-guard-open-editor').click()
    await expect(draft(page)).toBeVisible()
}

async function expectLanding(page: Page) {
    await expect(discard(page)).toHaveCount(0)
    await expect(landing(page)).toBeVisible()
    await expect(editor(page)).toHaveCount(0)
    // the address is the subject: the held move goes to the first page of the package also in the history
    await expect(page).toHaveURL(/\/shortcutstub$/)
}

test('"Keep editing" stays, and "Discard" goes to the page of the navigator above', async ({
    page,
}) => {
    await openEditor(page)
    await draft(page).fill('unsaved draft')

    await page.getByTestId('stub-guard-leave').click()
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(discard(page)).toHaveCount(0)
    await expect(draft(page)).toHaveValue('unsaved draft')
    // the address is the subject: a move that the guard holds does not change it
    await expect(page).toHaveURL(/\/shortcutstub\/guard\/edit$/)

    await page.getByTestId('stub-guard-leave').click()
    await discard(page).click()
    await expectLanding(page)
})

// A load of the page opens the editor as the only page of its navigator: nothing is below it there
test('"Discard" goes there also when the editor is the first page of its navigator', async ({
    page,
}) => {
    await openEditor(page)
    await page.reload()
    await draft(page).fill('draft after a load')

    await page.getByTestId('stub-guard-leave').click()
    await discard(page).click()
    await expectLanding(page)
})
