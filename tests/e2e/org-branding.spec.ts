// Settings → Branding: the name and the color of the organization. A test that saves has a server of its own, because
// other specs of the worker look at the name.
import type { Browser, Page } from '@playwright/test'
import { newMemberOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { login, loginAs, openSettingsItem, openUserMenu, PHONE } from './helpers'

const nameInput = (page: Page) => page.getByTestId('org-name-input')
const nameSave = (page: Page) => page.getByTestId('org-name-save')
const colorInput = (page: Page) => page.getByTestId('brand-color-input')
const colorSave = (page: Page) => page.getByTestId('brand-color-save')
const swatch = (page: Page) => page.getByTestId('brand-color-swatch')

async function openAsAdmin(page: Page, server: TestServer): Promise<void> {
    const { email, password } = await newMemberOf(server, 'admin')
    await loginAs(page, email, password, { startAt: server.url })
    await openSettingsItem(page, 'Branding')
}

/** What a visitor with no session sees above the sign-in form. */
async function expectSignInName(browser: Browser, server: TestServer, name: string) {
    const context = await browser.newContext()
    const visitor = await context.newPage()
    await visitor.goto(server.url)
    await expect(visitor.getByTestId('sign-in-org').getByText(name, { exact: true })).toBeVisible()
    await context.close()
}

async function saveName(page: Page, name: string): Promise<void> {
    await nameInput(page).fill(name)
    await nameSave(page).click()
}

test('an admin changes the name, and the title, the rail and a visitor get it', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    await expect(nameInput(page)).toHaveValue('Test Organization')
    await expect(nameSave(page)).toBeDisabled()

    await saveName(page, '  Harbor   Dental ')
    // The field shows what the server stored
    await expect(nameInput(page)).toHaveValue('Harbor Dental')
    await expect(nameSave(page)).toBeDisabled()
    await expect(page).toHaveTitle('TinyCld: Harbor Dental — Settings — Branding')
    await expect(page.getByTestId('nav-home').getByTestId('org-logo')).toHaveAccessibleName(
        'Harbor Dental'
    )
    await expectSignInName(browser, server, 'Harbor Dental')
})

test('refuses an empty name and a long one', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Branding')
    await nameInput(page).fill('  ')
    await nameSave(page).click()
    await expect(page.getByText('Enter a name')).toBeVisible()
    await nameInput(page).fill('🦷'.repeat(256))
    await nameInput(page).press('Enter')
    await expect(page.getByText('The name can have at most 255 characters.')).toBeVisible()
    await expect(page).toHaveTitle('TinyCld: Test Organization — Settings — Branding')
})

test('refuses a color that is not # and six hex digits', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Branding')
    await colorInput(page).fill('#12zz45')
    await colorSave(page).click()
    await expect(page.getByText('Enter # and six hex digits, like #0d9488')).toBeVisible()
    // A swatch repairs it
    await page.getByRole('button', { name: 'Red berry', exact: true }).click()
    await expect(page.getByText('Enter # and six hex digits, like #0d9488')).toHaveCount(0)
})

test('a color stays after a reload, a swatch fills it, and Use default clears it', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    await expect(colorInput(page)).toHaveValue('')
    await expect(swatch(page)).toHaveCSS('background-color', 'rgb(13, 148, 136)')
    // It gets a value from the server, so the value is saved before the reload
    const other = await page.context().newPage()
    await other.goto(`${server.url}/a/settings/organization`)
    await expect(colorInput(other)).toHaveValue('')

    await colorInput(page).fill('#1E40AF')
    await colorSave(page).click()
    await expect(colorInput(other)).toHaveValue('#1e40af')
    await page.reload()
    await expect(colorInput(page)).toHaveValue('#1e40af')
    await expect(swatch(page)).toHaveCSS('background-color', 'rgb(30, 64, 175)')

    const redBerry = page.getByRole('button', { name: 'Red berry', exact: true })
    const useDefault = page.getByRole('button', { name: 'Use default', exact: true })
    await redBerry.click()
    await expect(colorInput(page)).toHaveValue('#980000')
    await expect(redBerry).toHaveAttribute('aria-pressed', 'true')
    await expect(useDefault).toHaveAttribute('aria-pressed', 'false')
    await useDefault.click()
    await expect(colorInput(page)).toHaveValue('')
    await expect(redBerry).toHaveAttribute('aria-pressed', 'false')
    await expect(useDefault).toHaveAttribute('aria-pressed', 'true')
    await colorSave(page).click()
    await expect(colorInput(other)).toHaveValue('')
    await page.reload()
    await expect(colorInput(page)).toHaveValue('')
    await expect(nameInput(page)).toHaveValue('Test Organization')
})

test('two managers at the same time do not lose the text or the value of the other', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Branding')
    await expect(nameInput(page)).toHaveValue('Test Organization')
    await nameInput(page).fill('Harbor')

    const context = await browser.newContext()
    const admin = await context.newPage()
    await openAsAdmin(admin, server)
    await saveName(admin, 'Acme')
    await colorInput(admin).fill('#1e40af')
    await colorSave(admin).click()

    // The field that the owner did not touch follows, and the text that the owner types stays
    await expect(colorInput(page)).toHaveValue('#1e40af')
    await expect(nameInput(page)).toHaveValue('Harbor')
    await nameSave(page).click()
    await expect(nameInput(admin)).toHaveValue('Harbor')
    await expect(colorInput(admin)).toHaveValue('#1e40af')

    // After its save, the field of the owner follows again
    await expect(nameSave(page)).toBeDisabled()
    await saveName(admin, 'Acme')
    await expect(nameInput(page)).toHaveValue('Acme')
    await context.close()
})

test('a text that the user types during a save stays', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const held = Promise.withResolvers<void>()
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        upstream.onMessage(async message => {
            if (JSON.parse(String(message)).t === 'writeResult') await held.promise
            socket.send(message)
        })
    })
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Branding')
    await nameInput(page).fill('Harbor')
    await nameSave(page).click()
    await expect(nameSave(page)).toBeDisabled()
    await nameInput(page).fill('Harbor Dental')
    held.resolve()
    await expect(nameSave(page)).toBeEnabled()
    await expect(nameInput(page)).toHaveValue('Harbor Dental')
    await expect(page).toHaveTitle('TinyCld: Harbor — Settings — Branding')
})

for (const [place, field] of [
    ['at the field', 'name'],
    ['above the field', undefined],
] as const) {
    test(`a refusal of the server shows ${place}, and the text stays`, async ({ page }) => {
        // In place of the server: the form refuses each name that the server refuses
        const error = { code: 'rejected', reason: 'refused', message: 'Not this name.', field }
        await page.routeWebSocket('**/ws', socket => {
            const server = socket.connectToServer()
            socket.onMessage(message => {
                const { t, id } = JSON.parse(String(message))
                if (t !== 'write') server.send(message)
                else socket.send(JSON.stringify({ t: 'writeResult', id, ok: false, error }))
            })
        })
        await login(page)
        await openSettingsItem(page, 'Branding')
        await nameInput(page).fill('Harbor')
        await nameSave(page).click()
        await expect(page.getByText('Not this name.', { exact: true })).toBeVisible()
        await expect(page.getByTestId('org-name-error')).toHaveCount(field ? 0 : 1)
        await expect(nameInput(page)).toHaveValue('Harbor')
        await expect(nameSave(page)).toBeEnabled()
        // The message is about the text before
        await nameInput(page).fill('Harbor Dental')
        await expect(page.getByText('Not this name.', { exact: true })).toHaveCount(0)
    })
}

test('a branding that did not load says so, and loads after another try', async ({ page }) => {
    let isRefused = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (!isRefused || frame.t !== 'sub' || frame.collection !== 'core/org_branding') {
                server.send(message)
                return
            }
            // In place of the server: no rule of it refuses this read
            socket.send(
                JSON.stringify({ t: 'error', id: frame.id, code: 'forbidden', message: 'no' })
            )
        })
    })
    await login(page, { startAt: '/a/settings/organization' })
    const failure = page.getByTestId('branding-failure')
    await expect(failure).toContainText('This setting did not load.')
    // An empty form would look like an organization with no name
    await expect(nameInput(page)).toHaveCount(0)

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(nameInput(page)).toHaveValue('Test Organization')
    await expect(failure).toHaveCount(0)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('an admin changes the name, and the drawer and a visitor get it', async ({
        page,
        browser,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await openAsAdmin(page, server)
        await expect(nameInput(page)).toHaveValue('Test Organization')
        await saveName(page, 'Harbor Dental')
        await expect(page).toHaveTitle('TinyCld: Harbor Dental — Settings — Branding')
        await openUserMenu(page)
        await expect(
            page.getByTestId('more-drawer').getByText('Harbor Dental', { exact: true })
        ).toBeVisible()
        await expectSignInName(browser, server, 'Harbor Dental')
    })
})
