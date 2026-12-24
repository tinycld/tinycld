// A package whose terms the owner declined: what each person sees. The seed of `termsstub` has the decision, so no test
// writes here. The decisions of the owner are in `package-terms-owner.spec.ts`.
// The gate is only in the client: the server refuses nothing because of terms, and no test here says that it does.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    clickSidebarItem,
    login,
    loginAs,
    navigateToPackage,
    openSettings,
    openUserMenu,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'
import {
    recordTestIds,
    STUB_PARTS,
    searchField,
    searchRows,
    stubChip,
    stubNav,
    TERMS_STUB,
    termsReview,
    termsWaiting,
} from './package-terms-helpers'

const LAYOUTS = [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]

const loginAsMember = (page: Page, startAt?: string) =>
    loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD, { startAt })

/**
 * Signs the owner in and waits until the page has the decision. Before that, each list leaves the package out in any case,
 * so an absence tells nothing. Go on with no new load.
 */
async function loginWithKnownTerms(page: Page) {
    await login(page, { startAt: TERMS_STUB.path })
    await expect(termsReview(page).getByTestId('pkg-terms-declined')).toBeVisible()
}

/** Another package is in the rail or the tab bar, so the list of the packages is there. */
const expectOtherApps = (page: Page) => expect(page.getByTestId('nav-shortcutstub')).toBeVisible()

for (const { layout, options, isPhone } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('a member waits for the owner, and nothing of the package mounts', async ({
            page,
        }) => {
            const seenTestIds = await recordTestIds(page)
            await loginAsMember(page, TERMS_STUB.path)
            await expect(termsWaiting(page)).toContainText(
                'Waiting for the owner to accept the terms of Terms Stub.'
            )
            // The page of the package has a field that takes the focus
            await page.keyboard.type('abc')
            await expect(page.getByTestId('pkg-terms-agree')).toHaveCount(0)
            await expectOtherApps(page)
            await expect(stubNav(page)).toHaveCount(0)
            if (isPhone) {
                await openUserMenu(page)
                await expect(stubNav(page)).toHaveCount(0)
            }
            const seen = await seenTestIds()
            expect(seen).toContain('pkg-terms-waiting')
            expect(seen.filter(id => [...STUB_PARTS, 'nav-termsstub'].includes(id))).toEqual([])
        })

        test('the owner reads the terms with a note, and the package has no icon', async ({
            page,
        }) => {
            const seenTestIds = await recordTestIds(page)
            await login(page, { startAt: TERMS_STUB.path })
            const review = termsReview(page)
            await expect(review.getByTestId('pkg-terms-body')).toContainText(TERMS_STUB.sentence)
            await expect(review.getByTestId('pkg-terms-declined')).toBeVisible()
            await expect(review.getByTestId('pkg-terms-agree')).toBeInViewport({ ratio: 1 })
            await expect(review.getByTestId('pkg-terms-decline')).toHaveCount(0)
            await expectOtherApps(page)
            await expect(stubNav(page)).toHaveCount(0)
            expect((await seenTestIds()).filter(id => STUB_PARTS.includes(id))).toEqual([])
        })

        test('an entry of the package is not in the sidebar of another package', async ({
            page,
        }) => {
            const seenTestIds = await recordTestIds(page)
            await loginWithKnownTerms(page)
            await navigateToPackage(page, 'automationstub')
            if (isPhone) await page.getByTestId('automationstub-open-sidebar').click()
            // The slot draws: an open package has an entry in it
            await expect(page.getByTestId('notestub-slot-item')).toBeVisible()
            await clickSidebarItem(page, 'Gizmo labels')
            await expect(page.getByTestId('gizmo-labels')).toBeVisible()
            // Each entry loads by itself, so the one of the closed package could draw after the other one
            await navigateToPackage(page, 'automationstub')
            if (isPhone) await page.getByTestId('automationstub-open-sidebar').click()
            await expect(page.getByTestId('notestub-slot-item')).toBeVisible()
            expect(await seenTestIds()).not.toContain('termsstub-slot-item')
        })
    })
}

test('the settings and the help do not show the package', async ({ page }) => {
    await loginWithKnownTerms(page)
    await openSettings(page)
    // Another package has a row there
    await expect(page.getByTestId('settings-account-automationstub-account-taxonomy')).toBeVisible()
    await expect(page.getByTestId(TERMS_STUB.settingsLink)).toHaveCount(0)

    await page.getByTestId('nav-help').click()
    const search = page.getByPlaceholder('Search help topics')
    await search.fill(TERMS_STUB.helpTopic)
    await expect(page.getByText(`No topics match “${TERMS_STUB.helpTopic}”.`)).toBeVisible()
})

test('the search has no filter and no row of the package', async ({ page }) => {
    await loginWithKnownTerms(page)
    await navigateToPackage(page, 'automationstub')
    await page.keyboard.press('/')
    const field = searchField(page)
    await expect(field).toBeFocused()
    await page.keyboard.type(`${TERMS_STUB.name}: `)
    await expect(field).toHaveValue(`${TERMS_STUB.name}: `)
    await expect(stubChip(page)).toHaveCount(0)
    // Two other packages have a row for this word, and the closed one has a row for each word
    await field.fill('onboarding')
    await expect(searchRows(page).filter({ hasText: 'Alpha onboarding subtitle' })).toBeVisible()
    await expect(searchRows(page).filter({ hasText: 'Beta onboarding subtitle' })).toBeVisible()
    // The count shows only when each package gave its answer
    const palette = page.getByRole('dialog', { name: 'Search', exact: true })
    await expect(palette.getByText('2 results', { exact: true })).toBeAttached()
    await expect(searchRows(page).filter({ hasText: 'Terms stub row' })).toHaveCount(0)
})

test('at the address of its settings screen, the owner gets the terms and a member waits', async ({
    page,
    browser,
    baseURL,
}) => {
    const seenTestIds = await recordTestIds(page)
    await login(page, { startAt: TERMS_STUB.settingsPath })
    await expect(termsReview(page)).toBeVisible()
    expect(await seenTestIds()).not.toContain('termsstub-settings-panel')

    const context = await browser.newContext({ baseURL })
    const member = await context.newPage()
    await loginAsMember(member, TERMS_STUB.settingsPath)
    await expect(termsWaiting(member)).toBeVisible()
    await context.close()
})
