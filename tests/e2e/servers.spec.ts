import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    openUserMenu,
    PHONE,
    signInWith,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

const hostOf = (url: string) => new URL(url).host

const savedHosts = (page: Page) =>
    page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('tinycld_servers') ?? '{}')
        const servers: { origin: string }[] = saved.state?.servers ?? []
        return servers.map(({ origin }) => new URL(origin).host)
    })

// The list holds ten. Nobody adds that many by hand in a test.
async function fillList(page: Page) {
    await page.evaluate(() => {
        const servers = Array.from({ length: 10 }, (_, index) => ({
            origin: `https://server-${index}.example.com`,
        }))
        const text = JSON.stringify({ state: { servers, active: null }, version: 0 })
        localStorage.setItem('tinycld_servers', text)
    })
    await page.reload()
}

async function connect(page: Page, address: string) {
    await page.getByTestId('server-address').fill(address)
    await page.getByTestId('connect-submit').click()
}

test('a user adds a server, signs in there and goes back', async ({
    page,
    server,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto('/')
    await page.getByTestId('change-server').click()
    // The page of the web app, and not the one of native, which offers a first server
    await expect(page.getByText('Your browser opens the page of the other server')).toBeVisible()
    await expect(page.getByTestId('connect-use-default')).toHaveCount(0)
    await page.getByTestId('connect-back').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
    await page.getByTestId('change-server').click()
    await connect(page, other.url)

    // the address is the subject: the name of the first server must not stay in it, where a copied link takes it along
    await expect(page).toHaveURL(`${other.url}/`)
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()

    const row = (url: string) => page.getByRole('menuitem', { name: hostOf(url), exact: true })
    await openUserMenu(page)
    await row(server.url).click()
    // the address is the subject: the sign-in form of each server looks the same
    await expect(page).toHaveURL(`${server.url}/`)
    await expect(page.getByTestId('identifier')).toBeVisible()
    await login(page)
    await openUserMenu(page)
    await expect(row(other.url)).toBeVisible()

    // A phone has the list in the More drawer
    await page.keyboard.press('Escape')
    await page.setViewportSize(PHONE)
    await expect(page.getByTestId('nav-more')).toBeVisible()
    await openUserMenu(page)
    await page.getByTestId(`drawer-server-${hostOf(other.url)}`).click()
    // the address is the subject: the sign-in form of each server looks the same
    await expect(page).toHaveURL(`${other.url}/`)
    await expect(page.getByTestId('identifier')).toBeVisible()
})

// full load: the test goes from one server to the other by their addresses, as from bookmarks
test('a full list drops its oldest server for a new one, and never for a hand-off', async ({
    page,
    server,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto(other.url)
    await fillList(page)
    await page.goto('/a/connect')
    await fillList(page)
    await connect(page, other.url)
    // the address is the subject: the sign-in form of each server looks the same
    await expect(page).toHaveURL(`${other.url}/`)
    await expect(page.getByTestId('identifier')).toBeVisible()
    const kept = await savedHosts(page)
    expect(kept).toHaveLength(10)
    expect(kept).not.toContain(hostOf(server.url))
    expect(kept).toContain('server-0.example.com')

    await page.goto(server.url)
    const own = await savedHosts(page)
    expect(own).toHaveLength(10)
    expect(own).toContain(hostOf(other.url))
    expect(own).not.toContain('server-0.example.com')
})

test('the form refuses an address that is not safe, and a text that is no address', async ({
    page,
}) => {
    // full load: the first load of a public page
    await page.goto('/a/connect')
    await connect(page, 'http://cloud.example.com')
    await expect(page.getByText('This address needs https.')).toBeVisible()
    await connect(page, 'no address')
    await expect(page.getByText('That is not a server address.')).toBeVisible()
    expect(await savedHosts(page)).toEqual([])
})

// full load: the first loads of two new tabs
test('a server leaves the list, and two tabs do not lose the servers of each other', async ({
    context,
}) => {
    const first = await context.newPage()
    const second = await context.newPage()
    await first.goto('/a/connect')
    await second.goto('/a/connect')
    await fillList(first)
    const row = (page: Page) =>
        page.getByRole('button', { name: 'server-3.example.com', exact: true })
    await expect(row(second)).toBeVisible()

    await second.getByRole('button', { name: 'Remove server-3.example.com' }).click()
    await expect(row(second)).toHaveCount(0)
    await expect(row(first)).toHaveCount(0)
    expect(await savedHosts(first)).toHaveLength(9)
})
