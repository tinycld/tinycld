import { expect, type Page, test } from '@playwright/test'
import { authKeyInitScript } from './auth-key-helpers'
import { appShell, packageScreen } from './helpers'

// The webServer started by playwright.config.ts serves the SPA and /api/*
// from a single PocketBase listener on E2E_PORT (static serve, no proxy).
// The test fires against the absolute URL because page.request runs outside
// the page's origin; PocketBase answers /api/* directly.
const PB_TEST_URL = `http://127.0.0.1:${process.env.E2E_PORT ?? 7200}`

// AsyncAuthStore (configured in packages/@tinycld/core/lib/pocketbase.ts) persists the
// PocketBase auth state via @react-native-async-storage/async-storage. On web, AsyncStorage
// v3's default export is the legacy localStorage-backed implementation, so the auth state
// lands in window.localStorage.
//
// The key is scoped per server (`pb_auth:<serverKey>`) so a device can hold
// sessions on several servers at once. It is a hash of the origin, so it must be
// DERIVED — and derived inside the page, because this stages auth before any
// navigation and so has no page to query first.
//
// Single-org: the old `tinycld_primary_org` key is gone — there is no org slug to
// land on, and nothing reads it anymore.

// Drop the singleton demo identity into localStorage before any app code runs, then
// navigate into the app shell. addInitScript fires before every navigation in the page's
// lifetime — by the time the app hydrates pb.authStore, the token + record are already
// staged, so the auth gate doesn't bounce us back to the login screen.
async function enterDemo(page: Page) {
    const res = await page.request.post(`${PB_TEST_URL}/api/demo/start`)
    expect(res.ok()).toBe(true)
    const auth = (await res.json()) as { token: string; record: unknown }

    await page.addInitScript(authKeyInitScript())
    await page.addInitScript(authValue => {
        // AsyncAuthStore.save serializes as JSON.stringify({ token, record }) — the
        // /api/demo/start response shape is exactly that, so we pass it straight through.
        window.localStorage.setItem(
            (window as unknown as { __PB_AUTH_KEY__: string }).__PB_AUTH_KEY__,
            authValue
        )
    }, JSON.stringify(auth))

    await page.goto('/')
}

// The marketing site's demo button links to /demo on the demo server. In a
// browser that URL is the whole entry point, so the spec loads it directly:
// it must start a demo against the server that served the page.
test('the /demo link starts a demo in the browser', async ({ page }) => {
    await page.goto('/demo')

    await appShell(page).waitFor({ state: 'visible' })
    await expect(page.getByText("You're in the demo workspace")).toBeVisible()
})

// The rail's own items, which are not packages.
const RAIL_CHROME = new Set(['home', 'help', 'settings', 'sidebar-toggle', 'more'])

async function activePackage(page: Page) {
    const marker = page.locator('[data-testid^="pkg-active-"]')
    await marker.waitFor({ state: 'attached' })
    return (await marker.getAttribute('data-testid'))?.replace('pkg-active-', '')
}

async function railPackages(page: Page) {
    const ids = await page
        .locator('[data-testid^="nav-"]')
        .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid') ?? ''))
    return ids.map(id => id.replace('nav-', '')).filter(slug => !RAIL_CHROME.has(slug))
}

// A link handed out to show one package (/demo/boards) starts the demo in that
// package, not the first one; a slug that is no package lands as /demo does.
test('a /demo/<slug> link starts the demo in that package', async ({ page }) => {
    await page.goto('/demo')
    await appShell(page).waitFor({ state: 'visible' })
    const first = await activePackage(page)
    const other = (await railPackages(page)).find(slug => slug !== first)
    expect(other, 'the shell needs two packages to tell the landing apart').toBeDefined()

    await page.goto(`/demo/${other}`)
    await expect(packageScreen(page, other ?? '')).toBeAttached()

    await page.goto('/demo/no-such-package')
    await expect(packageScreen(page, first ?? '')).toBeAttached()
})

// When the demo cannot start, the screen offers the demo link in a browser.
// That link keeps the package of a /demo/<slug> link.
test('the browser link of a failed demo start keeps the package', async ({ page, context }) => {
    await context.route('**/api/demo/start', route => route.fulfill({ status: 500, body: '{}' }))
    // The link goes to the public demo server, which a test must not reach.
    await context.route('https://demo.tinycld.org/**', route => route.abort())
    await page.goto('/demo/boards')
    await expect(page.getByText("Couldn't start the demo")).toBeVisible()

    const opened = context.waitForEvent('request', request =>
        request.url().startsWith('https://demo.tinycld.org/')
    )
    await page.getByText('Open the demo in your browser').click()
    expect((await opened).url()).toBe('https://demo.tinycld.org/demo/boards?web=1')
})

// iOS and Android verify the demo link domain from these files, and the demo
// server has no website to serve them from. iOS ignores the file unless it is
// application/json.
test('the server serves the universal-link files', async ({ page }) => {
    const aasa = await page.request.get(`${PB_TEST_URL}/.well-known/apple-app-site-association`)
    expect(aasa.ok()).toBe(true)
    expect(aasa.headers()['content-type']).toContain('application/json')
    expect(JSON.stringify(await aasa.json())).toContain('org.tinycld.app')

    const assetLinks = await page.request.get(`${PB_TEST_URL}/.well-known/assetlinks.json`)
    expect(assetLinks.ok()).toBe(true)
    expect(JSON.stringify(await assetLinks.json())).toContain('org.tinycld.app')
})

test.describe('demo lead capture', () => {
    test('submits via the welcome modal on first arrival', async ({ page }) => {
        await enterDemo(page)
        await appShell(page).waitFor({ state: 'visible' })

        await expect(page.getByText("You're in the demo workspace")).toBeVisible()

        await page.getByTestId('email').fill('e2e-intro@example.com')
        await page.getByTestId('reason').fill('e2e intro modal path')
        await page.getByRole('button', { name: 'Submit and explore' }).click()

        await expect(page.getByText("You're in the demo workspace")).not.toBeVisible()
        await expect(page.getByTestId('demo-banner-cta')).toBeVisible()
    })

    test('skipped on first arrival, submitted later via banner link', async ({ page }) => {
        await enterDemo(page)
        await appShell(page).waitFor({ state: 'visible' })

        await page.getByRole('button', { name: 'Skip for now' }).click()
        await expect(page.getByText("You're in the demo workspace")).not.toBeVisible()

        await expect(page.getByTestId('demo-banner-cta')).toBeVisible()
        await page.getByTestId('demo-banner-cta').click()

        await expect(page.getByText('Tell us about yourself')).toBeVisible()
        await page.getByTestId('email').fill('e2e-banner@example.com')
        await page.getByTestId('reason').fill('e2e banner path')
        await page.getByTestId('demo-followup-submit').click()

        await expect(page.getByText('Tell us about yourself')).not.toBeVisible()
        await expect(page.getByTestId('demo-banner-cta')).toBeVisible()
    })

    test('invalid email keeps the welcome modal open with an error', async ({ page }) => {
        await enterDemo(page)
        await appShell(page).waitFor({ state: 'visible' })

        await expect(page.getByText("You're in the demo workspace")).toBeVisible()

        await page.getByTestId('email').fill('not-an-email')
        await page.getByRole('button', { name: 'Submit and explore' }).click()

        await expect(page.getByText("You're in the demo workspace")).toBeVisible()
        // FormErrorSummary surfaces the same message at the top of the form
        // in addition to the per-field error, so the unscoped match is
        // ambiguous; .first() picks whichever renders first.
        await expect(page.getByText('Enter a valid email').first()).toBeVisible()
    })
})
