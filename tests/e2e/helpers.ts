import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect, type Locator, type Page, type WebSocketRoute } from '@playwright/test'
// Route shapes come from the app's own helper so the specs can't drift from it.
// org-routes has no runtime dependency (its only import is `import type`), so
// it is safe to pull into Playwright's plain-Node context.
import { APP_PREFIX, appHref } from '@tinycld/core/lib/org-routes'
import { settleRealtimeReleases, trackRealtimeClients } from './realtime-release.ts'

export const TEST_USER_EMAIL = process.env.TEST_USER_LOGIN || 'user@tinycld.org'

// DEPRECATED — use appShell(page) instead.
//
// LANDED_URL matches "we're inside the authenticated app shell" by URL. It is
// kept only because it is re-exported from @tinycld/core/e2e-helpers and a
// package outside this repo may still import it; nothing here uses it.
//
// Two things make it a poor gate, both learned the hard way. It hardcodes a
// package list, so the day the app-shell CI job assembled without those
// packages every wait timed out (hence `shortcut-stub` in the list). And a URL
// changes when the router ACCEPTS a navigation, not when the screen commits —
// so waits on it race a still-loading chunk, and when the route shape shifts
// underneath them they hang for the full timeout while the app works fine.
// appShell()/packageScreen() assert what the user can actually see.
const APP_SECTIONS = 'contacts|settings|help|mail|drive|calendar|calc|text|shortcut-stub'
export const LANDED_URL = new RegExp(`/(?:${APP_SECTIONS})(?:/|$|\\?)`)
export const TEST_USER_PASSWORD = process.env.TEST_USER_PW || 'TestUser1234!'
export const TEST_USER_USERNAME = process.env.TEST_USER_USERNAME ?? 'tester'
// The seeded user's display name. It MUST match TEST_DEFAULTS.userName in
// scripts/seed-db.ts, which has no env override either.
export const TEST_USER_NAME = 'Test User'

// isPackageLinked checks whether a given feature package is present in this
// workspace. Tests that depend on package-contributed routes or collections
// should guard with `test.skip(!isPackageLinked('mail'), ...)` so they run when
// the package is present (dev/package CI) and skip when the app shell runs
// standalone (its own CI).
//
// A feature is "present" when its sibling member dir exists at the workspace
// root and carries a manifest.ts (the marker that makes a dir a member — see
// tinycld.packages.ts). The old `<checkout>/packages/@tinycld/<slug>` layout is
// gone: features are now flat sibling dirs under the workspace root, resolved
// the same way as shortcutStubInstalled() below.
export function isPackageLinked(slug: string): boolean {
    // tinycld/tests/e2e/helpers.ts → tinycld/tests → tinycld → workspace root → <slug>/manifest.ts
    const manifest = path.resolve(import.meta.dirname, '..', '..', '..', slug, 'manifest.ts')
    return fs.existsSync(manifest)
}

// The keyboard-shortcut and connection-indicator specs drive a minimal stub package
// (shortcut-stub) scaffolded by tests/scripts/scaffold-shortcut-stub.ts. The scaffold
// writes the package at <workspaceRoot>/shortcut-stub (sibling of tinycld/).
export function shortcutStubInstalled(): boolean {
    // tinycld/tests/e2e/helpers.ts → tinycld/tests → tinycld → workspace root → shortcut-stub/
    const stubDir = path.resolve(import.meta.dirname, '..', '..', '..', 'shortcut-stub')
    return fs.existsSync(stubDir)
}

// Guard for the stub-dependent specs. A plain dev workspace usually hasn't
// scaffolded shortcut-stub, so those specs skip (their nav entry + landing route
// are absent and they'd otherwise hang). On CI the scaffold step is mandatory
// (ci.yml "Scaffold shortcut-stub package" runs before e2e) — so we DON'T allow a
// silent skip there: if the stub is missing on CI the scaffold step regressed, and
// the specs should fail loudly rather than vanish into a green run. Returns the
// `test.skip` condition (true = skip); throws on CI when the stub is absent.
//
// Pass it to `test.skip` as a callback (`test.skip(() => skipWithoutShortcutStub(), …)`),
// never as a value. The callback runs before each test, so on CI a missing stub
// fails each test of the e2e run. A value runs when the spec file loads, so the
// throw would also break `playwright test --list` in `tinycld-pkg check`, which
// runs on CI without the stubs.
//
// `tinycld-pkg test:e2e <spec files>` sets TINYCLD_E2E_REQUIRE_STUBS: a run of
// named files that all skip would otherwise report green. A bare dev
// `playwright test` still skips.
export function skipWithoutShortcutStub(): boolean {
    return skipWithoutStub('shortcut-stub', 'scaffold-shortcut-stub.ts')
}

// The forms builder spec drives the form host declared by the forms-host-stub
// package (tests/scripts/scaffold-forms-host-stub.ts), a sibling of tinycld/.
// Same rule as skipWithoutShortcutStub. Pass it as a callback.
export function skipWithoutFormsStub(): boolean {
    return skipWithoutStub('forms-host-stub', 'scaffold-forms-host-stub.ts')
}

// The reports specs drive the salesstub package (tests/scripts/scaffold-reports-stub.ts),
// whose report sources and rows exist only there. Same rule as skipWithoutShortcutStub.
// Pass it as a callback.
export function skipWithoutReportsStub(): boolean {
    return skipWithoutStub('salesstub', 'scaffold-reports-stub.ts')
}

function skipWithoutStub(stub: string, scaffoldScript: string): boolean {
    const stubDir = path.resolve(import.meta.dirname, '..', '..', '..', stub)
    if (fs.existsSync(stubDir)) return false
    if (process.env.CI || process.env.TINYCLD_E2E_REQUIRE_STUBS) {
        throw new Error(`${stub} is not scaffolded: run tests/scripts/${scaffoldScript} first`)
    }
    return true
}

// The sign-in POST occasionally returns a transient 400 under parallel CI
// load (PocketBase auto-cancels an overlapping auth request, or the expand
// query races), surfacing as an inline "Failed to authenticate." with the
// form still mounted — the redirect never fires and a single click wedges
// the whole test. Rather than a single fire-and-hope click, submit and then
// race the post-login redirect against that error banner; on the error,
// resubmit. Credentials are correct (the same ones log in across the suite),
// so a bounded retry deterministically clears the race without touching the
// timeout.
// The authenticated app shell, whichever chrome this viewport renders:
// PackageRail (nav-home) on tablet/desktop, MobileTabBar (nav-more) on mobile.
//
// Prefer this over waitForURL(LANDED_URL) for "did we get into the app". A URL
// changes when the router accepts a push — before the target screen's chunk has
// loaded, let alone committed — so URL-gated waits both race and, when the
// route shape shifts underneath them, hang for the full timeout while the app
// sits there working perfectly. LANDED_URL additionally hardcoded a package
// list, which broke CI the day the shell assembled without those packages.
export function appShell(page: Page): Locator {
    return page.getByTestId('nav-home').or(page.getByTestId('nav-more')).first()
}

// The screen for `pkg` is mounted (not merely routed to). Stamped by the
// workspace layout from activePkgSlug, which app/(app)/_layout sets after the
// route commits.
export function packageScreen(page: Page, pkg: string): Locator {
    return page.getByTestId(`pkg-active-${pkg}`)
}

// Every signed-in page this file gives a spec releases its realtime client
// when it closes (see realtime-release.ts). The releases of earlier tests are
// awaited first, so their detached clients do not slow this test's writes.
async function startTrackedSession(page: Page) {
    await settleRealtimeReleases()
    trackRealtimeClients(page.context())
}

// `startAt` lets a spec begin at a deep route instead of '/', to exercise the
// "sign in, land back on the route you asked for" path. Defaults to '/', so
// every existing caller is unaffected.
//
// `landed` replaces the app shell as the sign that the sign-in is done, for a
// `startAt` route that renders outside the shell (the setup guide's steps).
/**
 * Wait until the post-sign-in landing has left '/' and the org root. The shell
 * mounts while the root still holds its <Redirect> to the first package; a
 * click made before that redirect lands is covered by the package it lands on.
 */
async function waitForLanding(page: Page) {
    const guestEmpty = page.getByTestId('guest-empty-state')
    await expect
        .poll(async () => {
            const { pathname } = new URL(page.url())
            const atRoot = pathname === '/' || pathname.replace(/\/$/, '') === APP_PREFIX
            return !atRoot || (await guestEmpty.count()) > 0
        })
        .toBe(true)
}

export async function login(page: Page, options: { startAt?: string; landed?: Locator } = {}) {
    await startTrackedSession(page)
    await page.goto(options.startAt ?? '/')
    // Idempotent: a helper earlier in the same test (createInvitedUser) may
    // have left the fixture session authenticated, in which case '/' redirects
    // straight into the shell and NO login form exists — filling it would hang
    // until the test budget dies. Race the two possible landings and
    // short-circuit when the shell is already up. (Cross-user sign-in goes
    // through loginAs, which clears storage first — this helper only ever
    // establishes the fixture user.)
    const identifierField = page.getByTestId('identifier')
    const landed = await Promise.race([
        identifierField
            .waitFor({ state: 'visible', timeout: 15_000 })
            .then(() => 'login-form' as const)
            .catch(() => 'neither' as const),
        (options.landed ?? page.getByTestId('nav-home'))
            .waitFor({ state: 'visible', timeout: 15_000 })
            .then(() => 'shell' as const)
            .catch(() => 'neither' as const),
    ])
    if (landed === 'shell') {
        await waitForLanding(page)
        return
    }

    await identifierField.fill(TEST_USER_USERNAME)
    await page.getByPlaceholder('Password').fill(TEST_USER_PASSWORD)

    // "We're in" = the authenticated app shell mounted. Single-org: post-login
    // lands on the bare root `/`, which then client-side <Redirect>s to the first
    // nav package — a SPA transition that doesn't fire a `load` event and whose
    // interim URL is the section-less `/`, so a waitForURL(LANDED_URL) hangs.
    // Gate on the shell chrome instead — timing- and route-independent.
    //
    // WHICH chrome depends on the viewport: WorkspaceLayout renders MobileLayout
    // (MobileTabBar, testID nav-more) below the mobile breakpoint and PackageRail
    // (testID nav-home) at or above it. Gating on nav-home alone made login()
    // unusable in any mobile-viewport spec — it waited out the full timeout for
    // an element that layout never renders. Accept either.
    const shellReady = options.landed ?? appShell(page)
    // Match EITHER message the sign-in form can render for a failed attempt.
    // 'Failed to authenticate' is the clean credential rejection; 'Something
    // went wrong' is the generic fallback in core/lib/errors.ts, which is what
    // a TRANSIENT failure under parallel load actually produces. Watching only
    // the first meant the common case never retried: the race below resolved
    // 'timeout' after 15s, fell through to a final 15s wait, and blew the 30s
    // test budget in beforeEach — taking every worker that hit the same moment
    // with it (three at once, in the run that surfaced this).
    const authError = page
        .getByText('Failed to authenticate', { exact: false })
        .or(page.getByText('Something went wrong', { exact: false }))
        .first()
    const maxAttempts = 3
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        // The button, not its text: the form validates asynchronously after the
        // fill and the button stays disabled until it passes. Playwright waits
        // for a disabled button, but a click on its text went through at once
        // and was ignored, so no sign-in was ever sent.
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        // Whichever resolves first wins: the shell mounting means we're in.
        const outcome = await Promise.race([
            shellReady
                .waitFor({ state: 'visible', timeout: 15_000 })
                .then(() => 'ok' as const)
                .catch(() => 'timeout' as const),
            authError
                .waitFor({ state: 'visible', timeout: 15_000 })
                .then(() => 'error' as const)
                .catch(() => 'timeout' as const),
        ])
        if (outcome === 'ok') {
            await waitForLanding(page)
            return
        }
        if (outcome === 'error' && attempt < maxAttempts) {
            // Wait out the visible error before re-clicking. It stays on screen
            // after a failed attempt, so an immediate retry would race the
            // banner it just saw and resolve 'error' again instantly, burning
            // every attempt in a few milliseconds without a real retry.
            await authError.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
            continue
        }
        // Timed out with no shell and no error banner, or exhausted retries: one
        // last direct wait so the failure surfaces with a clear message + screenshot.
        await shellReady.waitFor({ state: 'visible', timeout: 15_000 })
        await waitForLanding(page)
        return
    }
}

export interface InvitedUser {
    username: string
    email: string
    password: string
}

// The second member the seed provisions ready-to-use (scripts/seed-db.ts,
// COLLABORATOR_DEFAULTS). These MUST match that file: playwright.config.ts
// never loads .env, so on a clean checkout the seed and this helper can only
// agree via a shared literal. The env vars are the CI override for both sides.
export const TEST_COLLABORATOR_EMAIL =
    process.env.TEST_COLLABORATOR_LOGIN || 'collaborator@tinycld.org'
export const TEST_COLLABORATOR_USERNAME = process.env.TEST_COLLABORATOR_USERNAME || 'collaborator'
// The DISPLAY name, which is what collaborative UI (presence avatars, caret
// labels) actually renders — so specs assert against this rather than a literal.
export const TEST_COLLABORATOR_NAME = 'Collaborator Tester'
export const TEST_COLLABORATOR_PASSWORD =
    process.env.TEST_COLLABORATOR_PW || process.env.TEST_USER_PW || TEST_USER_PASSWORD

/**
 * A SECOND signed-in person, in their own browser context.
 *
 * Use this whenever a spec needs "somebody else" — a viewer to gate, a
 * collaborator to see a live edit, a non-member to refuse. It signs in the
 * pre-seeded collaborator account, which costs ONE login (~1.4s) against
 * createInvitedUser's ~5.8s: that helper drives the entire invite arc through
 * the UI (two full app boots) and leaves the owner's page stranded on Settings,
 * forcing every caller into a second login() just to get back to their board.
 * That setup cost — not the assertions — is what made seven boards specs carry
 * test.slow() and then time out on CI.
 *
 * Reach for createInvitedUser instead ONLY when the invite flow itself is under
 * test, or when the spec MUTATES the account's credentials (change-password,
 * password-reset): this account is shared across the run, so changing its
 * password would break every later spec that signs in with it.
 *
 * The caller's own `page` is untouched — no re-login needed afterwards.
 *
 *     const { page: bobPage, user: bob, close } = await signInAsCollaborator(page)
 *     try { ... } finally { await close() }
 */
export async function signInAsCollaborator(
    page: Page,
    options: { startAt?: string } = {}
): Promise<{
    page: Page
    user: InvitedUser
    close: () => Promise<void>
}> {
    const context = await page.context().browser()!.newContext()
    const collaboratorPage = await context.newPage()
    await loginAs(collaboratorPage, TEST_COLLABORATOR_USERNAME, TEST_COLLABORATOR_PASSWORD, options)
    return {
        page: collaboratorPage,
        user: {
            username: TEST_COLLABORATOR_USERNAME,
            email: TEST_COLLABORATOR_EMAIL,
            password: TEST_COLLABORATOR_PASSWORD,
        },
        close: async () => {
            await context.close()
            await settleRealtimeReleases()
        },
    }
}

// Provision a fresh org member via the invite flow, in an isolated browser
// context, and return its credentials. Signup is disabled, so the only way to
// mint a throwaway account is an owner invite: the owner (shared TEST_USER)
// sends an invite, the invitee accepts and sets a password. The invitee is a
// full member of the deployment with its OWN username/email/password — so a spec that
// mutates a password (change-password, password-reset) can operate on this
// account without touching TEST_USER_PASSWORD, which every other spec's login()
// depends on. Runs in its own context so the owner's auth doesn't leak in and
// the returned page can be used (or discarded) independently.
//
// The credentials are unique per call because the e2e DB is reset across runs but
// NOT between tests: a caller label, Date.now(), the worker index and a per-worker
// counter (two workers running the same test can start in the same millisecond).
// Usernames stay within 32 characters. Pass an `email` so the account can drive
// email-addressed flows (e.g. password reset by email). Pass a `name` when a spec
// finds the invitee by name (a share candidate).
//
// This costs two full app boots and an owner sign-in for each call. A spec that
// only needs a member of its own (its rows apart from every other spec's) gets
// one far cheaper from tests/e2e/member-fixtures.ts.
let invitedCount = 0

/** Unique credentials for a throwaway member (createInvitedUser's comment has the format). */
export function newInvitedUser(label: string): InvitedUser {
    invitedCount += 1
    const stamp = `${Date.now()}-${process.env.TEST_WORKER_INDEX ?? '0'}-${invitedCount}`
    const user: InvitedUser = {
        username: `${label}${stamp}`,
        email: `${label}-${stamp}@example.com`,
        password: 'InvitedPass1!',
    }
    // A longer one is refused by the invite form, and the test then fails far from here.
    expect(user.username.length, `username ${user.username}`).toBeLessThanOrEqual(32)
    return user
}

/** Signs the owner (the shared TEST_USER) in and opens Settings → Members. */
export async function openMembers(page: Page) {
    await login(page)
    await navigateToPackage(page, 'settings')
    // SPA-click into Members — a page.goto here is the hard-nav this file's
    // own docs forbid (tears down the SPA and cancels in-flight chunk loads).
    await page.getByText('Members', { exact: true }).first().click()
}

/**
 * Sends an invite from the Members screen `page` is on, and returns the token of
 * its accept link. The page is on the Members screen again when this returns, so
 * one page can send any number of invites.
 */
export async function sendInvite(page: Page, user: InvitedUser): Promise<string> {
    // No URL wait: getByText auto-waits for 'Invite' to be actionable, which
    // proves the Members screen rendered. The URL only proves the router
    // accepted the push.
    await page.getByText('Invite', { exact: true }).click()
    await expect(page.getByText('Invite a teammate', { exact: true })).toBeVisible({
        timeout: 10_000,
    })
    await page.getByTestId('username').fill(user.username)
    await page.getByTestId('email').fill(user.email)
    await page.getByText('Add user and invite', { exact: true }).click()

    // The invite-link panel surfaces the accept URL directly (no auto-email).
    await expect(page.getByTestId('invite-link-step')).toBeVisible({ timeout: 10_000 })
    const urlText = await page.getByTestId('invite-link-url').textContent()
    const tokenMatch = urlText?.match(/\/accept-invite\/([0-9a-f]{64})/)
    if (!tokenMatch) throw new Error(`invite link had no token: ${urlText}`)
    await page.getByTestId('invite-link-done').click()
    return tokenMatch[1]
}

/** The invitee opens the accept link on `inviteePage`, sets a password and lands in the app. */
export async function acceptInvite(
    inviteePage: Page,
    token: string,
    user: InvitedUser,
    name = 'Invited Tester'
) {
    // The prefixed path buildInviteURL mints (approutes.Href). The server used
    // to also forward the pre-/a shape, which this line exercised; that
    // redirect is gone, so the legacy form now 404s like any other unknown
    // path.
    await startTrackedSession(inviteePage)
    await inviteePage.goto(`/a/accept-invite/${token}`)
    await expect(inviteePage.getByText("You're invited", { exact: true })).toBeVisible({
        timeout: 10_000,
    })
    await inviteePage.getByTestId('name').fill(name)
    await inviteePage.getByTestId('password').fill(user.password)
    await inviteePage.getByTestId('confirmPassword').fill(user.password)
    await inviteePage.getByText(/Set password and sign in/i).click()
    await appShell(inviteePage).waitFor({ state: 'visible', timeout: 15_000 })
}

export async function createInvitedUser(
    page: Page,
    label: string,
    options: { name?: string } = {}
): Promise<{ user: InvitedUser; inviteePage: Page; close: () => Promise<void> }> {
    const user = newInvitedUser(label)

    // --- Owner sends the invite (username + email) from Settings → Members ---
    await openMembers(page)
    const token = await sendInvite(page, user)

    // --- Invitee accepts in a fresh context and sets its password ---
    const inviteeContext = await page.context().browser()!.newContext()
    const inviteePage = await inviteeContext.newPage()
    await acceptInvite(inviteePage, token, user, options.name)

    const close = async () => {
        await inviteeContext.close()
        await settleRealtimeReleases()
    }
    return { user, inviteePage, close }
}

// Signs the browser out by clearing its storage on /api/health, a same-origin
// page that runs no app code. Clearing on an app page races the app: its
// authRefresh (at boot, and on a timer after) saves the token again after the
// clear, and the next load is still signed in. Storage is origin-scoped, so
// the clear cannot run on about:blank either. The caller navigates next.
export async function clearSession(page: Page) {
    await page.goto('/api/health')
    await page.evaluate(() => {
        window.localStorage.clear()
        window.sessionStorage.clear()
    })
}

// Sign in as a specific (non-fixture) user by identifier + password. Mirrors
// login() but for accounts minted via createInvitedUser. `startAt`, as in
// login(), begins at a deep route that the sign-in lands back on.
export async function loginAs(
    page: Page,
    identifier: string,
    password: string,
    options: { startAt?: string } = {}
) {
    await startTrackedSession(page)
    await clearSession(page)
    await page.goto(options.startAt ?? '/')
    await page.getByTestId('identifier').fill(identifier)
    await page.getByPlaceholder('Password').fill(password)
    await page.getByText('Sign in', { exact: true }).last().click()
    await appShell(page).waitFor({ state: 'visible', timeout: 15_000 })
    await waitForLanding(page)
}

// True when `target` is the top-most thing at its own position, i.e. no other
// screen covers it. The probe point is clamped into the viewport so a target
// taller than the window is still tested where it can be seen.
async function isOnTop(target: Locator): Promise<boolean> {
    return target.evaluate(element => {
        const box = element.getBoundingClientRect()
        const x = Math.min(Math.max(box.left + box.width / 2, 0), window.innerWidth - 1)
        const y = Math.min(Math.max(box.top + box.height / 2, 0), window.innerHeight - 1)
        const hit = document.elementFromPoint(x, y)
        return hit !== null && (element.contains(hit) || hit.contains(element))
    })
}

// Navigate to a package's org-scoped route via the rail link in the app
// shell. We click the rail link rather than calling page.goto() because
// goto is a hard browser navigation that cancels every in-flight fetch,
// including any lazy chunk the previous route had already started
// loading. On CI that cancellation triggers a 5+ second retry/recompile
// cycle inside Metro, and the package's screen chunk (lazy() in
// tinycld.config.ts) doesn't settle until after the test's first
// assertion has already timed out. Clicking does SPA navigation through
// expo-router: previously-loaded chunks stay loaded, the new package's
// chunk downloads cleanly without contention, and the page never tears
// down + remounts.
//
// Returns once the URL has changed. Callers that need to wait for a
// specific element (sidebar mount, an inbox row, a button) can pass
// an opt-in `waitFor` Locator and the helper forwards it to
// `locator.waitFor({ state: 'visible' })`. Examples:
//
//     await navigateToPackage(page, 'mail', {
//         waitFor: page.getByRole('button', { name: 'Compose' }),
//     })
//     await navigateToPackage(page, 'drive', {
//         waitFor: page.getByTestId('package-sidebar-mounted'),
//     })
//
// No default wait — layouts vary (MobileLayout in core doesn't
// render PackageSidebar, packages like text/calc don't contribute
// one), so there's no universal post-navigation signal. The caller
// knows which UI it's about to interact with; let it gate on that.
//
// `pkg` is the lowercase slug (mail, calendar, drive, ...).
export async function navigateToPackage(page: Page, pkg: string, options?: { waitFor?: Locator }) {
    // Gate on the SCREEN, not the URL. `pkg-active-<slug>` is stamped by the
    // workspace layout from activePkgSlug, which app/(app)/_layout sets only
    // after the route commits — so it means "this package is mounted". A URL
    // changes at the START of a SPA transition, while the target's lazy chunk
    // is still loading, which is why the URL-based version needed
    // `waitUntil: 'commit'` everywhere and still raced.
    //
    // settings/help are app chrome, not packages: app/(app)/_layout maps them
    // to activePkgSlug=null on purpose (they leave the rail highlight where it
    // was), so no `pkg-active-*` marker ever appears for them. Gate those on
    // their own heading instead — waiting for the marker would hang forever.
    // The Reports hub is chrome too, but the rail has no link to it: a spec
    // opens it through a package's own link (openReportsHub of reports-helpers).
    const CHROME_HEADINGS: Record<string, (p: Page) => Locator> = {
        settings: p => p.getByText('Settings', { exact: true }).first(),
        help: p => p.getByText('Help', { exact: true }).first(),
    }
    const chromeHeading = CHROME_HEADINGS[pkg]
    const onTarget = chromeHeading ? chromeHeading(page) : packageScreen(page, pkg)

    // Don't navigate if we're already there, or if we're about to be. login()
    // returns as soon as the shell mounts, but the index then <Redirect>s to
    // the first nav package — which IS this package when it's the only one
    // installed. Clicking the rail in that window fires a SECOND navigation to
    // the same route while the first is still streaming its chunks, and that
    // interruption wedges the screen/sidebar chunk in Metro ("loaded but never
    // committed" → the sidebar watchdog remounts for ~45s → the list lands
    // scrolled and double-clicks misfire).
    //
    // The short wait only applies where that redirect may still be in flight;
    // anywhere else nothing is auto-heading here, so a miss costs nothing and
    // we click the rail.
    // The app root is APP_PREFIX ('/a'), and '/' is the pre-auth landing that
    // redirects into it — either can be the transient spot the post-login
    // redirect is passing through. The package's own root counts too: the URL
    // can already read `/a/<pkg>` while that package is still mounting, and a
    // rail click then sends a second navigation into a screen that is landing.
    const landingPathname = new URL(page.url()).pathname
    const redirectMayBeInFlight =
        landingPathname === '/' ||
        landingPathname === APP_PREFIX ||
        landingPathname === appHref(pkg)
    // Visible is not enough: a screen another screen covers is still laid out
    // (Settings -> Groups stays mounted under a board pushed over it) and
    // Playwright reports it visible. Trusting it skips the navigation and the
    // caller then finds the wrong screen on top. So the target also has to be
    // what the user would hit at its own position.
    //
    // A chrome heading is plain text that a package screen can show too (a
    // package's own "Settings" or "Reports" sidebar item), so for chrome the
    // URL must also be inside the area. No post-login redirect ever lands on a
    // chrome area, so this check does not race a landing.
    const isInsideChrome =
        landingPathname === appHref(pkg) || landingPathname.startsWith(`${appHref(pkg)}/`)
    // Where no redirect is in flight, the check looks one time, with no wait.
    // A waitFor with a 1ms timeout is not that: it often times out before its
    // first look, so a target that is on screen reads as absent. The rail click
    // that follows then hangs on a phone, where the rail is not drawn.
    const isShown = redirectMayBeInFlight
        ? onTarget.waitFor({ state: 'visible', timeout: 2000 }).then(
              () => true,
              () => false
          )
        : onTarget.isVisible()
    const alreadyThere =
        (!chromeHeading || isInsideChrome) && (await isShown) && (await isOnTop(onTarget))

    if (!alreadyThere) {
        // The rail button by its own testID, not by href: a package's rail
        // link deep-links the user's last visited item (e.g. /a/calc/<id>),
        // and a screen left mounted but hidden (mail's thread rows,
        // /a/mail/<id>) has links with the same hrefs earlier in the page.
        const railLink = page.getByTestId(`nav-${pkg}`).filter({ visible: true }).first()
        await railLink.waitFor({ state: 'visible' })
        await railLink.click()
        await onTarget.waitFor({ state: 'visible' })
    }

    if (options?.waitFor) {
        await options.waitFor.waitFor({ state: 'visible' })
    }
}

/**
 * Open one item of the Settings index. Settings opens over the package that
 * was on screen, and that package's sidebar can hold an item with the same
 * label (mail's "Rules"), so the click is scoped to the settings index and
 * waits for it to show.
 */
export async function openSettingsItem(page: Page, label: string) {
    await page.getByTestId('nav-settings').click()
    const index = page.getByTestId('settings-index')
    await index.waitFor({ state: 'visible' })
    await index.getByText(label, { exact: true }).click()
}

/**
 * The report view on screen. A package that draws reports in a stack keeps the
 * earlier report screens mounted, hidden, under the one shown; they carry the
 * same test ids.
 */
export function shownReport(page: Page): Locator {
    return page.getByTestId('report-screen').filter({ visible: true })
}

/**
 * A test id in the report on screen itself, never in its drill panel (D4): with
 * the panel open, the panel draws its own chips, table, rows and cells under the
 * same ids. The builder's preview is searched too: on a phone its sheet draws
 * outside the report screen.
 */
export function inStatement(page: Page, testId: string): Locator {
    return page
        .locator('[data-testid="report-screen"], [data-testid="report-builder"]')
        .filter({ visible: true })
        .locator(`[data-testid="${testId}"]:not([data-testid="report-drill-panel"] *)`)
}

/**
 * Waits until the report table's layout is fitted to the width its rows have now
 * (the table's data-fit-width equals the row probe's width), and returns the rule
 * that laid it out: 'one-line', 'desktop', 'tablet', 'mobile' or 'auto'. Call it
 * after each setViewportSize before reading the table's geometry. With no scope it
 * reads the report's own table, not its drill panel's; pass the panel to read that.
 */
export async function waitForTableFit(page: Page, scope?: Locator): Promise<string> {
    const table = scope ? scope.getByTestId('report-table') : inStatement(page, 'report-table')
    let layout = ''
    await expect
        .poll(
            async () => {
                // evaluateAll does not wait for the table: a poll reads what is drawn now.
                layout = await table.evaluateAll(tables => {
                    const [element] = tables
                    if (!(element instanceof HTMLElement)) return ''
                    const probe = element.querySelector<HTMLElement>(
                        '[data-testid="report-width-probe"]'
                    )
                    if (!probe || element.dataset.fitWidth === undefined) return ''
                    const drawn = probe.getBoundingClientRect().width
                    const isSettled = Math.abs(drawn - Number(element.dataset.fitWidth)) < 1
                    return isSettled ? (element.dataset.layout ?? '') : ''
                })
                return layout
            },
            { message: 'the report table fits its layout to the width its rows have' }
        )
        .not.toBe('')
    return layout
}

/** Open Settings → Account → Security from the user menu. */
export async function openAccountSecurity(page: Page) {
    await page.getByLabel('User menu').click()
    await page.getByRole('menu').getByText('Settings', { exact: true }).click()
    const accountGroup = page.getByText('Account', { exact: true }).locator('..')
    await accountGroup.getByText('Security', { exact: true }).click()
    await page.getByTestId('totp-section').waitFor({ state: 'visible' })
}

export async function clickSidebarItem(page: Page, label: string) {
    await page.getByText(label, { exact: true }).click()
}

/**
 * A collaborative-document outage: the room's websocket drops and every
 * reconnect is refused until `end()`. Drives the path a flaky network or a
 * server restart drives, without taking the browser offline — the offline
 * overlay would cover the editor, and the edits typed DURING the outage are
 * the point.
 *
 * Install before the page opens the document. `begin()` closes the live
 * connection with a going-away code and refuses later upgrades; `end()` lets
 * the next reconnect through to the real server.
 */
export async function realtimeOutage(page: Page): Promise<{
    begin: () => Promise<void>
    end: () => Promise<void>
}> {
    let blocked = false
    let live: { page: WebSocketRoute; server: WebSocketRoute } | null = null
    await page.routeWebSocket(/\/api\/realtime\//, ws => {
        if (blocked) {
            ws.close({ code: 1001, reason: 'outage' })
            return
        }
        live = { page: ws, server: ws.connectToServer() }
    })
    return {
        async begin() {
            blocked = true
            // Both sides: an explicit close of the server route alone does not
            // reach the page's WebSocket.
            live?.server.close({ code: 1001, reason: 'outage' })
            live?.page.close({ code: 1001, reason: 'outage' })
            live = null
        },
        async end() {
            blocked = false
        },
    }
}
