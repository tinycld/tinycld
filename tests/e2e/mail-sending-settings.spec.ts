// Settings → Mail sending. A test that writes has a server of its own: the settings are of the server. A test server
// captures all mail until it starts again, so no test here sends mail, and none proves that the values work with a mail
// server.
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { loseAnswerOf } from './changed-answers'
import { withSettings } from './harness/operator-settings'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    TEST_USER_PASSWORD,
} from './helpers'
import { changeSettings, isDryRun, SETTINGS_ROUTE, watchSettingWrites } from './operator-writes'

const PASSWORD_AHEAD =
    'The new password is in use already. Restart the server now, so that the other new values are in use too.'
const PENDING = 'Restart the server to use the new value.'
const DEPLOYMENT = 'The configuration of the server sets this value. Change it there.'
const OFF_TEXT = 'While sending is off, no mail goes out. Invitations and links show in the app.'
const PASSWORD = 'mail-password-of-the-test'

const sending = (page: Page) => page.getByTestId('mail-sending')
const input = (page: Page, name: string) => page.getByTestId(`mail-${name}`)
const state = (page: Page) => page.getByTestId('mail-password-state')
const save = (page: Page) => page.getByTestId('mail-save')

async function open(page: Page, url: string): Promise<void> {
    await login(page, { startAt: url })
    await openSettingsItem(page, 'Mail sending')
}

/** The button is also disabled while the save runs, so its text says when the save ended. */
async function saved(page: Page): Promise<void> {
    await expect(save(page)).toBeDisabled()
    await expect(save(page)).toHaveText('Save')
}

async function fillServer(page: Page): Promise<void> {
    await input(page, 'from').fill('Crew <crew@example.org>')
    await input(page, 'host').fill('smtp.example.org')
    await input(page, 'password').fill(PASSWORD)
    await sending(page).click()
}

/** All that the browser keeps and shows. A password of the server must be in none of it. */
const keptByTheBrowser = (page: Page) =>
    page.evaluate(() =>
        JSON.stringify([
            { ...localStorage },
            { ...sessionStorage },
            document.body.innerHTML,
            [...document.querySelectorAll('input')].map(one => one.value),
        ])
    )

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner sets up mail and turns it off, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await open(page, server.url)
        await expect(page.getByText(OFF_TEXT)).toBeVisible()
        await expect(sending(page)).toHaveAttribute('aria-checked', 'false')
        await expect(state(page)).toHaveText('Not set')
        await expect(save(page)).toBeDisabled()

        await sending(page).click()
        await save(page).click()
        await expect(page.getByText('Sending mail needs a sender.')).toBeVisible()
        await expect(page.getByText('Sending mail needs a mail server.')).toBeVisible()
        expect(writes).toEqual([])
        // The form moves the focus to the first wrong input in a timer, so the test waits for it
        await expect(input(page, 'from')).toBeFocused()
        await sending(page).click()

        await fillServer(page)
        await input(page, 'replyTo').fill('help@example.org')
        await input(page, 'port').fill('2525')
        await input(page, 'username').fill('crew')
        await input(page, 'security').click()
        await page.getByTestId('mail-security-tls').click()
        // The server asks for the password again, and the save then goes on
        await askForProof(page, `${SETTINGS_ROUTE}/*`)
        await save(page).click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await saved(page)
        // The first write is the one that the server refused. Sending goes on last
        expect(writes).toEqual([
            'mail.smtp.password',
            'mail.smtp.password',
            'mail.smtp.security',
            'mail.from',
            'mail.replyTo',
            'mail.smtp.host',
            'mail.smtp.port',
            'mail.smtp.username',
            'mail.transport',
        ])
        await expect(page.getByText(PENDING)).toBeVisible()
        // The password applies at the next send, and the other values only after the restart
        await expect(page.getByText(PASSWORD_AHEAD)).toBeVisible()
        await expect(input(page, 'password')).toHaveValue('')
        await expect(state(page)).toHaveText('Set')
        expect(await keptByTheBrowser(page)).not.toContain(PASSWORD)

        // The server still runs with the old values, and the page shows the stored ones
        await page.reload()
        await expect(sending(page)).toHaveAttribute('aria-checked', 'true')
        await expect(input(page, 'from')).toHaveValue('Crew <crew@example.org>')
        await expect(input(page, 'port')).toHaveValue('2525')
        await expect(state(page)).toHaveText('Set')
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)

        writes.length = 0
        await sending(page).click()
        await input(page, 'replyTo').fill('')
        await save(page).click()
        await saved(page)
        expect(writes).toEqual(['mail.transport'])
        await page.reload()
        await expect(sending(page)).toHaveAttribute('aria-checked', 'false')
        await expect(input(page, 'replyTo')).toHaveValue('')
    })
}

test('a value that the server refuses shows on its input, and writes nothing', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await open(page, server.url)
    // The server refuses values that the form takes, and this test cannot write one of them: the
    // refusal is made up
    await page.route(`**${SETTINGS_ROUTE}/mail.from`, route => {
        const message = 'the setting mail.from does not pass its check: mail.from not_valid'
        const error = { code: 'invalid_value', message }
        return route.fulfill({ status: 400, json: { error } })
    })
    await fillServer(page)
    await save(page).click()
    await expect(page.getByText('The server does not accept this value.')).toBeVisible()
    await expect(input(page, 'from')).toHaveAttribute('aria-invalid', 'true')
    expect(writes).toEqual([])
})

test('a save that fails in the middle says what is stored', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await open(page, server.url)
    let isFailed = false
    await page.route(`**${SETTINGS_ROUTE}/mail.transport`, route => {
        if (isFailed) return route.continue()
        isFailed = true
        return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
    })
    await fillServer(page)
    await save(page).click()
    const report = page.getByText(
        'Stored: Password, Sender, Mail server. Not stored: Send mail. The new password is in use now.'
    )
    await expect(report).toBeVisible()
    await expect(state(page)).toHaveText('Set')
    await expect(input(page, 'password')).toHaveValue('')
    await expect(sending(page)).toHaveAttribute('aria-checked', 'true')

    writes.length = 0
    await save(page).click()
    await saved(page)
    await expect(report).toHaveCount(0)
    expect(writes).toEqual(['mail.transport'])
})

test('after a save that fails in the middle, the value from before it can be saved again', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await open(page, server.url)
    await page.route(`**${SETTINGS_ROUTE}/mail.smtp.port`, route =>
        isDryRun(route.request())
            ? route.continue()
            : route.fulfill({
                  status: 403,
                  json: { error: { code: 'not_allowed', message: 'no' } },
              })
    )
    // The save ends after each read of the page, so the new values are there before its error
    let release = () => {}
    const isShown = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route('**/api/ferrobase/v1/operator/me', async route => {
        await isShown
        await route.continue()
    })
    await input(page, 'host').fill('smtp.example.org')
    await input(page, 'port').fill('2525')
    await save(page).click()
    await expect(page.getByText(PENDING)).toBeVisible()
    await expect(save(page)).toHaveText('Saving…')
    release()
    await expect(page.getByText('Stored: Mail server. Not stored: Port.')).toBeVisible()
    await expect(save(page)).toHaveText('Save')

    await input(page, 'host').fill('')
    await input(page, 'port').fill('')
    await save(page).click()
    await saved(page)
    await page.reload()
    await expect(sending(page)).toBeVisible()
    await expect(input(page, 'host')).toHaveValue('')
    await expect(page.getByText(PENDING)).toHaveCount(0)
})

test('a cancelled password in the middle of the writes says what is stored', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await open(page, server.url)
    await askForProof(page, `${SETTINGS_ROUTE}/mail.from`)
    await fillServer(page)
    await save(page).click()
    await page.getByTestId('reauth-password').waitFor()
    await page.keyboard.press('Escape')
    await expect(
        page.getByText(
            'Stored: Password. Not stored: Sender, Mail server, Send mail. The new password is in use now.'
        )
    ).toBeVisible()
    await expect(input(page, 'from')).toHaveValue('Crew <crew@example.org>')
})

test('the owner removes the password', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    await open(page, server.url)
    await input(page, 'password').fill(PASSWORD)
    await save(page).click()
    await saved(page)
    await expect(state(page)).toHaveText('Set')
    await page.getByTestId('mail-password-remove').click()
    await expect(
        page.getByText('The server deletes the stored value, and the removal applies at once.')
    ).toBeVisible()
    // The server removes the value, and the page gets no answer
    await loseAnswerOf(page, `${SETTINGS_ROUTE}/mail.smtp.password`)
    await page.getByTestId('mail-password-remove-confirm').click()
    await expect(state(page)).toHaveText('Not set')
    await expect(page.getByTestId('mail-password-remove')).toHaveCount(0)
    await expect(page.getByText('The server did not answer. Try again.')).toHaveCount(0)
})

test('after a lost answer, the page does not know whether the password is stored', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await open(page, server.url)
    await input(page, 'password').fill(PASSWORD)
    await loseAnswerOf(page, `${SETTINGS_ROUTE}/mail.smtp.password`)
    await save(page).click()
    await expect(
        page.getByText('It is not known whether the new password is stored. Save again.')
    ).toBeVisible()
    await expect(input(page, 'password')).toHaveValue(PASSWORD)

    await page.unroute(`**${SETTINGS_ROUTE}/mail.smtp.password`)
    await save(page).click()
    await saved(page)
    await expect(input(page, 'password')).toHaveValue('')
    await expect(page.getByText('It is not known whether')).toHaveCount(0)
})

test('a change of a key that is locked now is said to be not saved', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    let isLocked = false
    await changeSettings(page, setting =>
        isLocked && setting.key === 'mail.from'
            ? { ...setting, writable: false, lock: 'deployment' }
            : setting
    )
    const writes = watchSettingWrites(page)
    await open(page, server.url)
    await input(page, 'from').fill('crew@example.org')
    await input(page, 'username').fill('crew')
    isLocked = true
    await save(page).click()
    await expect(
        page.getByText('Not saved, because the app cannot change these now: Sender.')
    ).toBeVisible()
    expect(writes).toEqual(['mail.smtp.username'])
})

test('a save whose last answer was lost still says what it did', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    let isLocked = false
    await changeSettings(page, setting =>
        isLocked && setting.key === 'mail.from'
            ? { ...setting, writable: false, lock: 'deployment' }
            : setting
    )
    await open(page, server.url)
    await input(page, 'from').fill('crew@example.org')
    await input(page, 'username').fill('crew')
    await input(page, 'password').fill(PASSWORD)
    isLocked = true
    // The answer of the last write of this save is lost, and not of the check before it
    await page.route(`**${SETTINGS_ROUTE}/mail.smtp.username`, async route => {
        if (isDryRun(route.request())) return route.continue()
        await route.fetch()
        await route.abort()
    })
    await save(page).click()
    await expect(
        page.getByText('Not saved, because the app cannot change these now: Sender.')
    ).toBeVisible()
    await expect(page.getByText(PASSWORD_AHEAD)).toBeVisible()
})

test('the text about the new password goes with the password', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await open(page, server.url)
    await input(page, 'host').fill('smtp.example.org')
    await input(page, 'password').fill(PASSWORD)
    await save(page).click()
    await saved(page)
    await expect(page.getByText(PASSWORD_AHEAD)).toBeVisible()
    await page.getByTestId('mail-password-remove').click()
    await page.getByTestId('mail-password-remove-confirm').click()
    await expect(state(page)).toHaveText('Not set')
    await expect(page.getByText(PASSWORD_AHEAD)).toHaveCount(0)
})

const UNUSED_NOTE =
    'At its last start, the server did not use some stored values. Each start tries them again. Correct what is wrong, and then restart the server. When nothing is wrong now, for example after an outage, a restart is enough.'

test('the page still says to restart after a save of only the password', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    let isLeftOut = false
    // Only a restart leaves a value out, and a test server has none. `server-restart.test.ts`
    // proves the values with a real restart
    await changeSettings(page, setting =>
        isLeftOut && setting.key === 'mail.smtp.host' && setting.stored
            ? { ...setting, pending: false, stored: { ...setting.stored, ignored: true } }
            : setting
    )
    await open(page, server.url)
    await input(page, 'host').fill('smtp.example.org')
    await save(page).click()
    await saved(page)
    await expect(page.getByText(UNUSED_NOTE)).toHaveCount(0)

    isLeftOut = true
    await input(page, 'password').fill(PASSWORD)
    await save(page).click()
    await saved(page)
    await expect(page.getByText(UNUSED_NOTE)).toBeVisible()
    await expect(page.getByText(PENDING)).toHaveCount(0)
})

test('a password that the user did not save is gone after they leave', async ({ page }) => {
    await login(page, { startAt: '/a/settings/mail' })
    await input(page, 'password').fill(PASSWORD)
    await openSettingsItem(page, 'Profile')
    await openSettingsItem(page, 'Mail sending')
    await expect(input(page, 'password')).toHaveValue('')
})

test('a value of the configuration of the server shows, and cannot be changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings({ FERROBASE_MAIL_FROM: 'ops@example.org' }, () =>
        startSecondServer()
    )
    await open(page, server.url)
    await expect(page.getByTestId('mail-from-value')).toHaveText('ops@example.org')
    await expect(page.getByText(DEPLOYMENT)).toBeVisible()
    await expect(input(page, 'from')).toHaveCount(0)
    await expect(input(page, 'host')).toBeVisible()
})

test('an admin has no link, and the page refuses', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password, { startAt: '/a/settings/mail' })
    await expect(page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(sending(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByTestId('settings-link-system-mail')).toHaveCount(0)
})
