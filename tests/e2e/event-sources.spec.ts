// The event sources of packages. The fixture package `notestub` is a host with the target `notestub` and gives one source to
// itself. `shortcutstub` gives one too, with the same id. `event-sources/registry.test.ts` of core has the failures.
import type { Page } from '@playwright/test'
import { setPackageAccess } from './harness/accounts'
import { expect, test } from './harness/test'
import { login, loginAs, navigateToPackage } from './helpers'

const sources = (page: Page) => page.getByTestId('notestub-source')

test('a host shows the sources in their order, and a press on an item opens its page', async ({
    page,
}) => {
    await login(page)
    await navigateToPackage(page, 'notestub')
    await expect(sources(page)).toHaveText([
        'Notes dueA note is due',
        'Shortcuts dueA shelf is due',
    ])

    await page.getByRole('link', { name: 'A shelf is due', exact: true }).click()
    await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
})

test('the source of a package that the user cannot open is not there', async ({
    page,
    server,
    newMember,
}) => {
    const { id, email, password } = await newMember()
    await loginAs(page, email, password)
    await navigateToPackage(page, 'notestub')
    // The second source shows first, so its list and its module are loaded: only the access can remove it
    await expect(sources(page)).toHaveText([
        'Notes dueA note is due',
        'Shortcuts dueA shelf is due',
    ])

    await setPackageAccess(server, id, 'shortcutstub', 'none')
    await expect(sources(page)).toHaveText(['Notes dueA note is due'])
})
