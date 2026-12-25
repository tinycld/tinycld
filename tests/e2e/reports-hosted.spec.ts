// A package that draws its reports on its own route: salesstub does for the source `salesstub.hosted`
// (`report-host.ts`, the slot `core.reportHost`). An address of core's route is a copied link, so a test opens it with a
// load.
import type { Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { login } from './helpers'
import { pressToolbar } from './report-view-helpers'
import {
    buildReports,
    hubRow,
    openReportsHub,
    seedReports,
    seedStub,
    TEAMS_SOURCE,
    uniqueName,
} from './reports-helpers'

const SOURCE = 'salesstub.hosted'

async function seedHosted(server: TestServer, title: string) {
    await buildReports(server)
    const [id = ''] = await seedReports(server, [{ title, source: SOURCE }])
    return id
}

/** A copied link: the address of core's route, which moves to the route of the package. */
async function openLink(page: Page, id: string) {
    await page.goto(`/a/reports/${id}`)
    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}$`))
}

test('a copied link opens on the route of the package, and its run has the query', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted link')
    const id = await seedHosted(server, title)
    await login(page)
    const north = uniqueName('North team')
    const south = uniqueName('South team')
    await seedStub(page, { teams: [{ name: north }, { name: south, region: 'south' }] })
    const queries: unknown[] = []
    page.on('request', request => {
        if (new URL(request.url()).pathname !== '/api/salesstub/reports/run') return
        queries.push(request.postDataJSON().query)
    })

    await openLink(page, id)

    await expect(page.getByTestId('report-title')).toHaveText(title)
    const table = page.getByTestId('report-table')
    await expect(table.getByText(north, { exact: true })).toBeVisible()
    await expect(table.getByText(south, { exact: true })).toHaveCount(0)
    expect(queries).not.toHaveLength(0)
    for (const query of queries) expect(query).toEqual({ region: 'north' })
})

test('a link keeps its sort on the route of the package', async ({ page, server }) => {
    const id = await seedHosted(server, uniqueName('Hosted sort'))
    await login(page)
    const first = uniqueName('A team')
    const last = uniqueName('B team')
    await seedStub(page, { teams: [{ name: first }, { name: last }] })

    await page.goto(`/a/reports/${id}?s=name%3Adesc`)

    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}\\?s=name%3Adesc$`))
    const cells = page.getByTestId('report-table').getByText(/^[AB] team /)
    await expect(cells).toHaveText([last, first])
})

test('a link to the builder keeps it open on the route of the package', async ({
    page,
    server,
}) => {
    const id = await seedHosted(server, uniqueName('Hosted edit'))
    await login(page)

    await page.goto(`/a/reports/${id}?edit=1`)

    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}\\?edit=1$`))
    await expect(page.getByTestId('report-builder')).toBeVisible()
})

test('the hub lists no report of a source that a package hosts', async ({ page, server }) => {
    const hosted = uniqueName('Hosted unlisted')
    await seedHosted(server, hosted)
    const listed = uniqueName('Listed')
    await seedReports(server, [{ title: listed, source: TEAMS_SOURCE, field: 'name' }])
    await login(page)

    await openReportsHub(page)

    await expect(hubRow(page, listed)).toBeVisible()
    await expect(hubRow(page, hosted)).toHaveCount(0)
})

test('a new report of a hosted source opens on the route of the package', async ({ page }) => {
    await login(page)
    await page.goto(`/a/reports/new?source=${SOURCE}`)
    await expect(page).toHaveURL(/\/salesstub\/reports\/new\?source=salesstub\.hosted$/)
    await expect(page.getByTestId('report-builder')).toBeVisible()
})

test('Back from a report on the route of a package goes to the screen of the package', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted back')
    const id = await seedHosted(server, title)
    await login(page)
    await openLink(page, id)
    await expect(page.getByTestId('report-title')).toHaveText(title)

    await page.getByTestId('report-back').click()

    await expect(page).toHaveURL(/\/salesstub\/reports$/)
    await expect(page.getByTestId('salesstub-reports')).toBeVisible()
})

test('a copy of a report on the route of a package opens on that route', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted copy')
    const id = await seedHosted(server, title)
    await login(page)
    await openLink(page, id)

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
