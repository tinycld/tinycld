// A package that draws its reports on its own route: salesstub does for the source `salesstub.hosted`
// (`report-host.ts`, the slot `core.reportHost`). An address of core's route is a copied link, so a test opens it with a
// load.
import type { Page, Route } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import { login, PHONE } from './helpers'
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

/** A test that reads the rows gives `contains`, a text that only its own teams have. */
async function seedHosted(server: TestServer, title: string, contains?: string) {
    await buildReports(server)
    const [id = ''] = await seedReports(server, [{ title, source: SOURCE, contains }])
    return id
}

/** A copied link: the address of core's route, which moves to the route of the package. */
// full load: a copied link opens with a load
// the address is the subject: it moves to the route of the package
async function openLink(page: Page, id: string) {
    await page.goto(`/a/reports/${id}`)
    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}$`))
}

// A text that only the chunk of `report-host.ts` has: the names of the chunks are hashes
const HOST_CHUNK = 'salesstub/reports/new?source='

/** Sends the file of the entry of the package to `act`, and every other script to the page. */
async function interceptHost(page: Page, act: (route: Route) => Promise<void>) {
    await page.route('**/assets/*.js', async route => {
        const response = await route.fetch()
        if ((await response.text()).includes(HOST_CHUNK)) return act(route)
        await route.fulfill({ response })
    })
}

/** Holds the file of the entry until `release`. */
async function holdHost(page: Page) {
    let release = () => {}
    const released = new Promise<void>(resolve => {
        release = resolve
    })
    await interceptHost(page, async route => {
        await released
        await route.continue()
    })
    return release
}

const failHost = (page: Page) => interceptHost(page, route => route.abort())

function runRequests(page: Page) {
    const urls: string[] = []
    page.on('request', request => {
        if (request.url().endsWith('/api/salesstub/reports/run')) urls.push(request.url())
    })
    return urls
}

// full load: a copied link opens with a load
// the address is the subject: it stays on core's route until the entry of the package is there
async function expectPending(page: Page, id: string, runs: string[]) {
    const release = await holdHost(page)
    await page.goto(`/a/reports/${id}`)
    await expect(page.getByTestId('report-loading')).toBeVisible()
    await expect(page.getByTestId('report-table')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/a/reports/${id}$`))
    expect(runs).toEqual([])
    release()
    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}$`))
}

// full load: a copied link opens with a load
// the address is the subject: it stays on core's route while the entry of the package fails
async function expectFailed(page: Page, id: string, runs: string[]) {
    await failHost(page)
    await page.goto(`/a/reports/${id}`)
    await expect(page.getByTestId('report-host-error')).toBeVisible()
    await expect(page.getByTestId('report-empty')).toHaveCount(0)
    await expect(page.getByTestId('report-export')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/a/reports/${id}$`))
    expect(runs).toEqual([])
    await page.unroute('**/assets/*.js')
    await page.getByTestId('report-host-retry').click()
    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}$`))
}

test('a hosted report waits for the entry of its package', async ({ page, server }) => {
    const title = uniqueName('Hosted pending')
    const id = await seedHosted(server, title)
    await login(page)

    await expectPending(page, id, runRequests(page))

    await expect(page.getByTestId('report-title')).toHaveText(title)
})

test('an entry that fails gives an error with Try again, and never an empty report', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted failed')
    const id = await seedHosted(server, title)
    await login(page)

    await expectFailed(page, id, runRequests(page))

    await expect(page.getByTestId('report-title')).toHaveText(title)
})

test('on a phone a hosted report shows the failed and the pending state', async ({
    page,
    server,
}) => {
    const id = await seedHosted(server, uniqueName('Hosted phone'))
    await login(page)
    await page.setViewportSize(PHONE)
    const runs = runRequests(page)

    await expectFailed(page, id, runs)
    await page.unroute('**/assets/*.js')
    runs.length = 0
    await expectPending(page, id, runs)
})

test('the hub lists its reports while the entry of a package fails', async ({ page, server }) => {
    const title = uniqueName('Hosted listed')
    await seedHosted(server, title)
    await login(page)
    await failHost(page)

    await openReportsHub(page)

    await expect(hubRow(page, title)).toBeVisible()
})

test('a copied link opens on the route of the package, and its run has the query', async ({
    page,
    server,
}) => {
    const title = uniqueName('Hosted link')
    const own = uniqueName('Link team')
    const id = await seedHosted(server, title, own)
    await login(page)
    const north = `North ${own}`
    const south = `South ${own}`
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

// full load: a copied link opens with a load
// the address is the subject: the move to the route of the package keeps the sort
test('a link keeps its sort on the route of the package', async ({ page, server }) => {
    const own = uniqueName('sort team')
    const id = await seedHosted(server, uniqueName('Hosted sort'), own)
    await login(page)
    const first = `A ${own}`
    const last = `B ${own}`
    await seedStub(page, { teams: [{ name: first }, { name: last }] })

    await page.goto(`/a/reports/${id}?s=name%3Adesc`)

    await expect(page).toHaveURL(new RegExp(`/salesstub/reports/${id}\\?s=name%3Adesc$`))
    const cells = page.getByTestId('report-table').getByText(own)
    await expect(cells).toHaveText([last, first])
})

// full load: a copied link opens with a load
// the address is the subject: the move to the route of the package keeps the query of the builder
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

// full load: a copied link opens with a load
// the address is the subject: core's address of a new report moves to the route of the package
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

    await expect(page.getByTestId('salesstub-reports')).toBeVisible()
})

// the address is the subject: the copy is another report, on the route of the package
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
