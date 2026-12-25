// A report on the route of a package: salesstub draws core's report view on `salesstub/reports/[id]`. The package has
// no screen that links there, so each test opens the address with a load, as from a bookmark.
import type { Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { login } from './helpers'
import { pressToolbar } from './report-view-helpers'
import { buildReports, seedReports, TEAMS_SOURCE, uniqueName } from './reports-helpers'

async function openOnPackageRoute(page: Page, server: TestServer, title: string) {
    await buildReports(server)
    const [id = ''] = await seedReports(server, [{ title, source: TEAMS_SOURCE }])
    await login(page)
    await page.goto(`/salesstub/reports/${id}`)
    await expect(page.getByTestId('report-title')).toHaveText(title)
    return id
}

test('Back from a report on the route of a package goes to the screen of the package', async ({
    page,
    server,
}) => {
    await openOnPackageRoute(page, server, uniqueName('Hosted back'))
    await page.getByTestId('report-back').click()

    await expect(page).toHaveURL(/\/salesstub\/reports$/)
    await expect(page.getByTestId('salesstub-reports')).toBeVisible()
})

test('a copy of a report on the route of a package opens on that route', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted copy')
    const id = await openOnPackageRoute(page, server, title)
    await pressToolbar(page, 'report-save-as', 'Save as…')
    const name = page.getByRole('textbox', { name: 'Save as', exact: true })
    await name.fill(`${title} two`)
    await name.press('Enter')

    await expect(page.getByTestId('report-title').filter({ visible: true })).toHaveText(
        `${title} two`
    )
    await expect(page).toHaveURL(/\/salesstub\/reports\/[^/?]+$/)
    await expect(page).not.toHaveURL(new RegExp(`/${id}$`))
})
