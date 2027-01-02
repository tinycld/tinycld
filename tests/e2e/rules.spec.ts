// Settings → Rules: the list, the builder and the history of the runs. No test makes a request to an outside address:
// the rule with a webhook is off. The rules with a long history come from the seed, because no client can write a run.
import type { Locator, Page } from '@playwright/test'
import { mention, newComment, openAs, startComment, startNote, withName } from './comment-steps'
import { deleteUser, disableUser, newMemberOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { holdWrites, watchSaves } from './held-writes'
import {
    findMember,
    helpTopicLink,
    layoutSizeOf,
    login,
    loginAs,
    openMembers,
    openSettingsItem,
    openUserMenu,
    PHONE,
} from './helpers'

test.use({ seedEnv: 'test-rules' })

/** The id that `seed-rules.ts` gives to the rule of the organization. */
const LINKED_RULE = '01JRVE5SEEDEDRVE000000000A'

const button = (scope: Page | Locator, name: string | RegExp) =>
    scope.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name })
const builder = (page: Page) => page.getByTestId('rule-builder')
const history = (page: Page) => page.getByTestId('run-history')
const nameInput = (page: Page) => page.getByTestId('rule-name')
const save = (page: Page) => page.getByTestId('rule-builder-save')
const rows = (page: Page) => page.getByTestId('rule-row')
const row = (page: Page, name: string) =>
    rows(page).filter({ has: page.getByText(name, { exact: true }) })
const param = (page: Page, key: string) =>
    page.getByTestId(`rule-param-${key}`).getByRole('textbox')

async function boxOf(target: Locator) {
    const box = await target.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

async function openRules(page: Page) {
    await openSettingsItem(page, 'Rules')
    await expect(page.getByTestId('rules-tab-personal')).toBeVisible()
}

async function openRulesAsOwner(page: Page) {
    await login(page)
    await openRules(page)
}

async function newRule(page: Page) {
    await page.getByTestId('rule-new').click()
    await expect(nameInput(page)).toBeFocused()
}

async function pickTrigger(page: Page, ref: string) {
    await button(page, /^Trigger: /).click()
    await page.getByTestId(`trigger-option-${ref}`).click()
}

async function addAction(page: Page, ref: string) {
    await button(page, 'add action').click()
    await page.getByTestId(`action-option-${ref}`).click()
}

async function saveRule(page: Page) {
    await save(page).click()
    await expect(builder(page)).toHaveCount(0)
}

async function createManualRule(page: Page, name: string, title = 't') {
    await newRule(page)
    await nameInput(page).fill(name)
    await pickTrigger(page, 'core:manual')
    await addAction(page, 'core:notify')
    await param(page, 'title').fill(title)
    await saveRule(page)
    await expect(row(page, name)).toBeVisible()
}

async function chooseInMenu(page: Page, name: string, item: string) {
    await row(page, name).getByTestId('rule-row-menu').click()
    await page.getByRole('menuitem', { name: item, exact: true }).click()
}

async function deleteRule(page: Page, name: string) {
    await chooseInMenu(page, name, 'Delete')
    const confirm = page.getByRole('dialog', { name: `Delete "${name}"?` })
    await button(confirm, 'Delete').click()
    await expect(row(page, name)).toHaveCount(0)
}

/** A second admin at the same time, in a browser of their own. */
async function signInAsSecondAdmin(page: Page, server: TestServer) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    const { id, email, password } = await newMemberOf(server, 'admin')
    const context = await browser.newContext()
    const adminPage = await context.newPage()
    await loginAs(adminPage, email, password, { startAt: server.url })
    return { id, email, page: adminPage, close: () => context.close() }
}

test.describe('Rules', () => {
    // The comments are those of the fixture package `notestub`: the trigger is of core, for each package with comments
    test('a rule for a mention runs when a person mentions its owner in a comment', async ({
        page,
        browser,
        server,
        newMember,
    }) => {
        const ann = await withName(server, await newMember(), 'Ann')
        const bea = await withName(server, await newMember(), 'Bea')
        const other = await openAs(browser, bea)
        await openRules(other.page)
        await newRule(other.page)
        await nameInput(other.page).fill('My mentions')
        await pickTrigger(other.page, 'core:mentioned-in-comment')
        await addAction(other.page, 'core:notify')
        await param(other.page, 'title').fill('A rule saw your name')
        await saveRule(other.page)
        await expect(row(other.page, 'My mentions')).toContainText(
            "I'm mentioned in a comment · Send me a notification"
        )

        await startNote(page, ann)
        const text = await startComment(page)
        await mention(page, text, bea)
        await text.press('ControlOrMeta+Enter')
        await expect(newComment(page)).toHaveCount(0)

        // The notification of the mention, and the one of the rule
        const bell = other.page.getByTestId('notification-bell')
        await expect(bell).toHaveAccessibleName('Notifications (2 unread)')
        await bell.click()
        await expect(
            other.page.getByTestId('notification-row').filter({ hasText: 'A rule saw your name' })
        ).toBeVisible()
        await other.close()
    })

    // The bell that shows the notification is not built, so the history says that the action was done
    test('create a manual rule, run it now, and see the action in its history', async ({
        page,
    }) => {
        await openRulesAsOwner(page)
        const name = 'Manual rule'
        await createManualRule(page, name, 'Hello')
        await expect(row(page, name)).toContainText('Run manually · Send me a notification')

        await chooseInMenu(page, name, 'Run now')
        await expect(page.getByText(`“${name}” started`)).toBeVisible()
        await expect(row(page, name).getByTestId('rule-last-run')).toContainText('Ran')

        await chooseInMenu(page, name, 'Run history')
        const run = history(page).getByTestId('rule-run')
        await expect(run).toHaveCount(1)
        await expect(run).toContainText('Matched')
        await expect(run.getByTestId('run-result-ok')).toContainText('Send me a notification')
    })

    test('validation surfaces both missing-name and missing-trigger errors', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await save(page).click()
        const summary = page.getByText('Please fix the following errors:', { exact: true })
        await expect(summary).toBeVisible()
        await expect(builder(page)).toContainText('Name is required')
        await expect(builder(page)).toContainText('Trigger is required')
        await expect(nameInput(page)).toBeFocused()
        await expect(nameInput(page)).toBeInViewport({ ratio: 1 })

        await button(builder(page), 'Cancel').click()
        await expect(builder(page)).toHaveCount(0)
    })

    test('toggle and delete a rule', async ({ page }) => {
        await openRulesAsOwner(page)
        const name = 'Toggle and delete'
        await createManualRule(page, name)

        await page.getByRole('switch', { name: `Disable ${name}` }).click()
        const off = page.getByRole('switch', { name: `Enable ${name}` })
        await expect(off).toHaveAttribute('aria-checked', 'false')

        await deleteRule(page, name)
        // The row is gone with its button, and the focus must not go to the start of the page
        await expect(page.getByTestId('rule-new')).toBeFocused()
    })

    test('the enabled switch toggles from the keyboard', async ({ page }) => {
        await openRulesAsOwner(page)
        const name = 'Keyboard switch'
        await createManualRule(page, name)
        const enabled = row(page, name).getByRole('switch')
        await expect(enabled).toHaveAttribute('aria-checked', 'true')
        await enabled.focus()
        await page.keyboard.press('Space')
        await expect(enabled).toHaveAttribute('aria-checked', 'false')
        await expect(enabled).toBeFocused()
        await page.keyboard.press('Space')
        await expect(enabled).toHaveAttribute('aria-checked', 'true')
        await page.keyboard.press('Enter')
        await expect(enabled).toHaveAttribute('aria-checked', 'false')
    })

    // The chosen row leaves the page as the menu closes, so the dialog must find the focus on the button of the menu
    test('a dialog opened from a row menu gives the focus back to the menu trigger', async ({
        page,
    }) => {
        await openRulesAsOwner(page)
        const name = 'Menu focus'
        await createManualRule(page, name)
        const trigger = row(page, name).getByTestId('rule-row-menu')
        await trigger.focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('menu')).toBeVisible()
        await page.keyboard.press('End')
        await expect(page.getByTestId('rule-row-delete')).toBeFocused()
        await page.keyboard.press('Enter')

        const confirm = page.getByRole('dialog', { name: `Delete "${name}"?` })
        await expect(confirm).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(confirm).toBeHidden()
        await expect(trigger).toBeFocused()
    })

    test('the history shows each kind of run, and loads more', async ({ page }) => {
        await openRulesAsOwner(page)
        await page.getByTestId('rules-tab-org').click()
        const seeded = row(page, 'Seeded history')
        await expect(seeded).toContainText('Running, started')
        await expect(seeded).toContainText('Failed 3 times in a row')

        await chooseInMenu(page, 'Seeded history', 'Run history')
        const runs = history(page).getByTestId('rule-run')
        await expect(runs).toHaveCount(20)
        await expect(runs.nth(0)).toContainText('Running')
        await expect(button(runs.nth(0), 'Run again')).toHaveCount(0)

        await expect(runs.nth(1)).toContainText('Failed')
        await expect(runs.nth(1)).toContainText('The email was not sent.')
        await expect(runs.nth(1)).toContainText('Name: Seeded Person')
        await expect(runs.nth(1).getByTestId('run-result-ok')).toHaveCount(1)
        await expect(runs.nth(1).getByTestId('run-result-error')).toContainText(
            'The mail server said no.'
        )
        await expect(runs.nth(2).getByTestId('run-result-skipped')).toContainText(
            'There is no address.'
        )
        await expect(runs.nth(3)).toContainText("Didn't match")

        await button(history(page), 'Load more').click()
        await expect(runs).toHaveCount(29)
        await expect(button(history(page), 'Load more')).toHaveCount(0)

        // The server refuses it, because the rule is off, and the user reads why
        await button(runs.nth(1), 'Run again').click()
        await expect(page.getByText('Turn this rule on to run it again.')).toBeVisible()
    })

    // The page loads by its address, as it does from a notification
    // the address is the subject: the close of a linked history takes the rule out of it
    test('the address of a notification opens the history of its rule', async ({ page }) => {
        await login(page, { startAt: `/a/settings/rules?rule=${LINKED_RULE}` })
        await expect(history(page)).toContainText('Seeded organization rule')
        await expect(history(page).getByTestId('rule-run')).toHaveCount(1)
        await button(history(page), 'Close').click()
        await expect(history(page)).toHaveCount(0)
        await expect(page).toHaveURL(/\/a\/settings\/rules$/)
        // The list below is the one of the rule
        await expect(row(page, 'Seeded organization rule')).toBeVisible()

        // full load: no link in the app has the address of a rule that is gone
        await page.goto('/a/settings/rules?rule=no-such-rule')
        await expect(history(page)).toContainText('This rule does not exist any more.')
        await button(history(page), 'Close').click()
        await expect(history(page)).toHaveCount(0)
        await expect(page).toHaveURL(/\/a\/settings\/rules$/)
    })

    // On native, a replace of the page by itself lost the pages behind it. The web does not have this fault, so this test
    // proves only the history of the browser
    // the address is the subject: each entry of the history that a close or Back reaches has no rule in it
    test('after the close of a linked history, Back opens the page before', async ({ page }) => {
        await page.setViewportSize(PHONE)
        await login(page)
        const openNotification = async () => {
            await openUserMenu(page)
            await page.getByTestId('notification-bell').click()
            await page
                .getByTestId('notification-row')
                .filter({ hasText: 'A rule was turned off' })
                .click()
            await expect(history(page)).toContainText('Seeded organization rule')
        }
        const close = async () => {
            await button(history(page), 'Close').click()
            await expect(history(page)).toHaveCount(0)
            await expect(page).toHaveURL(/\/a\/settings\/rules$/)
        }
        // From a page outside the settings
        await openNotification()
        await close()

        await openSettingsItem(page, 'About')
        const about = page.getByRole('heading', { name: 'About', exact: true })
        await expect(about).toBeVisible()
        await openNotification()
        await close()
        await page.goBack()
        await expect(about).toBeVisible()

        // The same press again, also when the page of the rules is open
        await openNotification()
        await close()
        await openNotification()
        await close()
        await page.goBack()
        await expect(page).toHaveURL(/\/a\/settings\/rules$/)
        await expect(history(page)).toHaveCount(0)
        await page.goBack()
        await expect(about).toBeVisible()
    })

    // An admin who becomes a member still has the old notification
    test('a member reads why the history of an organization rule is not shown', async ({
        page,
        newMember,
    }) => {
        const { email, password } = await newMember('member')
        const startAt = `/a/settings/rules?rule=${LINKED_RULE}`
        await loginAs(page, email, password, { startAt })
        await expect(history(page)).toContainText('Only an owner or an admin can see the runs')
        await expect(history(page)).not.toContainText('No runs yet.')
    })

    test('"Run again" starts the rule that is on', async ({ page, startSecondServer }) => {
        // The rule goes on, and the other tests need it off
        const server = await startSecondServer()
        await login(page, { startAt: server.url })
        await openRules(page)
        await page.getByTestId('rules-tab-org').click()
        await page.getByRole('switch', { name: 'Enable Seeded history' }).click()
        await chooseInMenu(page, 'Seeded history', 'Run history')
        const runs = history(page).getByTestId('rule-run')
        await expect(runs.nth(0)).toContainText('Running')
        await button(runs.nth(1), 'Run again').click()
        // The owner has another name than the condition asks for, so the new run at the top sends no email
        await expect(runs.nth(0)).toContainText("Didn't match")
        await expect(runs.nth(1)).toContainText('Running')
    })

    test('a change and a delete by another admin keep the typed text', async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await login(page, { startAt: `${server.url}/a/settings/rules?rule=${LINKED_RULE}` })
        await button(history(page), 'Close').click()
        const name = 'Seeded organization rule'
        await chooseInMenu(page, name, 'Edit')
        await nameInput(page).fill('My text')

        const other = await signInAsSecondAdmin(page, server)
        await openRules(other.page)
        await other.page.getByTestId('rules-tab-org').click()
        await chooseInMenu(other.page, name, 'Edit')
        await nameInput(other.page).fill('Their text')
        await saveRule(other.page)
        await expect(builder(page)).toContainText('This rule changed after you opened it.')

        await deleteRule(other.page, 'Their text')
        await expect(builder(page)).toContainText('This rule was deleted')
        await expect(nameInput(page)).toHaveValue('My text')
        await save(page).click()
        await expect(builder(page)).toContainText('This rule does not exist any more.')
        await other.close()
    })

    test('the open list of an admin shows whose rights an organization rule uses, and follows', async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const author = await signInAsSecondAdmin(page, server)
        await openRules(author.page)
        await author.page.getByTestId('rules-tab-org').click()
        const name = 'Rule of another admin'
        await createManualRule(author.page, name)
        await author.close()

        const reader = await signInAsSecondAdmin(page, server)
        await openRules(reader.page)
        await reader.page.getByTestId('rules-tab-org').click()
        const runsAs = row(reader.page, name).getByTestId('rule-runs-as')
        await expect(runsAs).toHaveText('Runs as New User')

        await login(page, { startAt: server.url })
        await openMembers(page)
        await (await findMember(page, author.email)).click()
        const drawer = page.getByRole('dialog', { name: 'New User', exact: true })
        await expect(drawer).toContainText(author.email)
        await page.getByTestId('role-option-member').click()
        await expect(page.getByTestId('role-option-member')).toBeChecked()
        await expect(runsAs).toHaveText('Runs as New User (no longer an admin)')

        await disableUser(server, author.id)
        await expect(runsAs).toHaveText('Runs as New User (disabled)')
        await deleteUser(server, author.email)
        await expect(runsAs).toHaveText('Runs as New User (deleted)')

        // The delete turned the rule off. Who turns it on takes the place of this person
        const enabled = row(reader.page, name).getByRole('switch')
        await expect(enabled).toHaveAccessibleName(`Enable ${name}`)
        await expect(enabled).not.toBeChecked()
        await enabled.click()
        await expect(enabled).toBeChecked()
        await expect(runsAs).toHaveText('Runs as New User')
        await reader.close()
    })

    // The link chose the list below the builder, and the rule of the link goes away
    test('a new rule keeps its text when the rule of the link is deleted', async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        await login(page, { startAt: `${server.url}/a/settings/rules?rule=${LINKED_RULE}` })
        await button(history(page), 'Close').click()
        await newRule(page)
        await nameInput(page).fill('My new rule')

        const other = await signInAsSecondAdmin(page, server)
        await openRules(other.page)
        await other.page.getByTestId('rules-tab-org').click()
        await deleteRule(other.page, 'Seeded organization rule')
        await expect(row(page, 'Seeded organization rule')).toHaveCount(0)
        await expect(nameInput(page)).toHaveValue('My new rule')
        await other.close()
    })

    // No user can cause it from the screen: the builder checks each part before it sends
    test('a refusal of the server shows at its action, also after a move', async ({ page }) => {
        const writes = await holdWrites(page)
        await openRulesAsOwner(page)
        await newRule(page)
        await nameInput(page).fill('Refused')
        await pickTrigger(page, 'core:manual')
        await addAction(page, 'core:notify')
        await param(page, 'title').fill('Hello')
        await addAction(page, 'core:post-webhook')
        // The notification has a field with the same key
        await page.getByRole('textbox', { name: 'URL' }).fill('https://example.com/hook')

        writes.start()
        await save(page).click()
        await writes.arrived()
        await button(page, 'Move Send me a notification down').click()
        const actions = page.getByTestId('rule-action')
        await expect(actions.nth(1)).toContainText('2. Send me a notification')
        const message = 'The server does not take this title.'
        await writes.refuse({
            code: 'rejected',
            reason: 'bad_param',
            field: 'actions.0.params.title',
            message,
        })
        await expect(actions.nth(1)).toContainText(message)
        await expect(actions.nth(0)).not.toContainText(message)
        await expect(param(page, 'title')).toHaveValue('Hello')
    })

    for (const { lost, isStored } of [
        { lost: 'answer', isStored: true },
        { lost: 'save', isStored: false },
    ]) {
        test(`a second save after a lost ${lost} makes one rule, with the newest text`, async ({
            page,
        }) => {
            const writes = await holdWrites(page)
            await openRulesAsOwner(page)
            await newRule(page)
            const first = `Lost ${lost}, first text`
            const newest = `Lost ${lost}, newest text`
            await nameInput(page).fill(first)
            await pickTrigger(page, 'core:manual')
            await addAction(page, 'core:post-webhook')
            await param(page, 'url').fill('https://example.com/hook')
            const secret = page.getByTestId('rule-param-secret').locator('input')
            await secret.fill('the-first-secret')

            writes.start()
            await save(page).click()
            if (isStored) await writes.loseAnswer()
            else await writes.loseWrite()
            // Soft: a wrong text must not hide a second rule
            await expect
                .soft(builder(page))
                .toContainText(
                    'The server did not answer. Your change may be saved: look before you try again.'
                )
            await expect.soft(builder(page)).not.toContainText('timed out')
            // There is nothing to correct
            await expect.soft(builder(page)).not.toContainText('Please fix the following errors:')
            // The rule can be on the server already, and there it keeps its scope
            await expect.soft(page.getByTestId('rule-scope-org')).toHaveCount(0)
            await expect
                .soft(builder(page))
                .toContainText('Personal. You cannot change this after a save.')
            writes.stop()

            await button(builder(page), 'Cancel').click()
            const leave = page.getByRole('dialog', { name: 'Leave this rule?' })
            await expect(leave).toContainText('the rule may be saved already')
            await button(leave, 'Keep editing').click()

            const wide = page.viewportSize()
            await page.setViewportSize({ width: 1280, height: 400 })
            const note = builder(page).getByText('See the message above.')
            await expect(note).toHaveText('See the message above.')
            if (wide) await page.setViewportSize(wide)
            await expect(note).toHaveCount(0)

            await nameInput(page).fill(newest)
            // The rule of the first save comes to this page, and it is no change of another person
            if (isStored) await expect(row(page, first)).toHaveCount(1)
            await expect(builder(page)).not.toContainText('This rule changed')
            await secret.fill('the-newest-secret')
            await saveRule(page)
            await expect(row(page, newest)).toHaveCount(1)
            await expect(row(page, first)).toHaveCount(0)
            await chooseInMenu(page, newest, 'Edit')
            await expect(secret).toHaveAttribute(
                'placeholder',
                'Saved. Enter a new one to replace it.'
            )
        })
    }

    test('after a lost answer, only a change of another admin gives the notice', async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = await holdWrites(page)
        await login(page, { startAt: server.url })
        await openRules(page)
        await page.getByTestId('rules-tab-org').click()
        const other = await signInAsSecondAdmin(page, server)
        await openRules(other.page)
        await other.page.getByTestId('rules-tab-org').click()
        const notice = 'This rule changed after you opened it.'
        const saveWithNoAnswer = async (duringSave = async () => {}) => {
            writes.start()
            await save(page).click()
            await writes.arrived()
            await duringSave()
            await writes.loseAnswer()
            await expect(builder(page)).toContainText('The server did not answer.')
            writes.stop()
        }

        await newRule(page)
        await nameInput(page).fill('Made')
        await pickTrigger(page, 'core:manual')
        await addAction(page, 'core:notify')
        await param(page, 'title').fill('Hello')
        await saveWithNoAnswer(() => nameInput(page).fill(''))
        // Beside the lost answer, there is a field to correct
        await expect(builder(page)).toContainText('Please fix the following errors:')
        await expect(builder(page)).toContainText('Name is required')
        await nameInput(page).fill('Made, and more')
        await expect(row(page, 'Made')).toHaveCount(1)
        await expect(builder(page)).not.toContainText(notice)
        await chooseInMenu(other.page, 'Made', 'Edit')
        await nameInput(other.page).fill('Theirs')
        await saveRule(other.page)
        await expect(builder(page)).toContainText(notice)
        await saveRule(page)

        // The same for a rule that was there at the open
        await chooseInMenu(page, 'Made, and more', 'Edit')
        await nameInput(page).fill('Edited')
        await saveWithNoAnswer()
        await nameInput(page).fill('Edited, and more')
        await expect(row(page, 'Edited')).toHaveCount(1)
        await expect(builder(page)).not.toContainText(notice)
        await saveRule(page)
        await expect(row(page, 'Edited, and more')).toBeVisible()
        await other.close()
    })

    test('a move during a save asks, and a refusal finds the text', async ({ page }) => {
        const writes = await holdWrites(page)
        await openRulesAsOwner(page)
        await newRule(page)
        await nameInput(page).fill('Held')
        await pickTrigger(page, 'core:manual')
        await addAction(page, 'core:notify')
        await param(page, 'title').fill('Hello')
        writes.start()
        await save(page).click()
        await writes.arrived()

        await page.goBack()
        // The write is on its way, so the question does not offer to discard it
        const ask = page.getByRole('dialog', { name: 'Leave during the save?' })
        await expect(ask).toContainText(
            'The rule is still being saved. If the save fails, your changes are lost.'
        )
        await expect(button(ask, 'Leave')).toBeVisible()
        await expect(button(ask, 'Discard')).toHaveCount(0)
        await button(ask, 'Keep editing').click()
        await writes.refuse({ code: 'rejected', reason: 'other', message: 'Not now.' })
        await expect(builder(page)).toContainText('Not now.')
        await expect(nameInput(page)).toHaveValue('Held')
        // After the refusal, the text is only here
        await page.goBack()
        const discard = page.getByRole('dialog', { name: 'Discard changes?' })
        await expect(discard).toContainText('Your changes to this rule are not saved.')
        await button(discard, 'Keep editing').click()

        // The save ends while the question is open: there is nothing to lose any more
        await save(page).click()
        await writes.arrived()
        await page.goBack()
        await expect(ask).toBeVisible()
        await writes.accept()
        await expect(ask).toHaveCount(0)
        await expect(builder(page)).toHaveCount(0)
        await expect(row(page, 'Held')).toBeVisible()
        // The guard is off
        await page.goBack()
        await expect(page.getByTestId('settings-index')).toBeVisible()
    })

    test('the rules and their runs say when they did not load, and load after another try', async ({
        page,
    }) => {
        const refused = new Set(['core/rules', 'core/rule_runs'])
        await page.routeWebSocket('**/ws', socket => {
            const server = socket.connectToServer()
            socket.onMessage(message => {
                const { t, id, collection } = JSON.parse(String(message))
                if (t !== 'sub' || !refused.has(collection)) {
                    server.send(message)
                    return
                }
                // In place of the server: no rule of it refuses this read to an owner
                socket.send(JSON.stringify({ t: 'error', id, code: 'forbidden', message: 'no' }))
            })
        })
        await openRulesAsOwner(page)
        const failure = page.getByTestId('rules-failure')
        await expect(failure).toContainText('This page did not load.')
        refused.delete('core/rules')
        await button(failure, 'Try again').click()
        await expect(failure).toHaveCount(0)

        await page.getByTestId('rules-tab-org').click()
        await chooseInMenu(page, 'Seeded history', 'Run history')
        const ofRuns = page.getByTestId('run-history-failure')
        await expect(ofRuns).toContainText('This page did not load.')
        refused.clear()
        await button(ofRuns, 'Try again').click()
        await expect(history(page).getByTestId('rule-run')).toHaveCount(20)
    })

    // It reads the groups by their ids, and names no package: the app can have any set of them
    test('the trigger menu groups packages in the sidebar order, core first', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await button(page, /^Trigger: /).click()
        await expect(page.getByTestId('trigger-option-core:manual')).toBeVisible()
        const idsOf = (prefix: string) =>
            page
                .locator(`[data-testid^="${prefix}"]:visible`)
                .evaluateAll(
                    (nodes, start) =>
                        nodes.map(node =>
                            (node.getAttribute('data-testid') ?? '').slice(start.length)
                        ),
                    prefix
                )
        const groups = await idsOf('trigger-group-')
        const rail = await idsOf('nav-')
        const others = groups.filter(pkg => pkg !== 'core')
        const inRail = rail.filter(pkg => others.includes(pkg))
        const notInRail = others.filter(pkg => !inRail.includes(pkg)).sort()
        expect(groups).toEqual(['core', ...inRail, ...notInRail])
    })

    test('the name field is focused when a new rule opens', async ({ page }) => {
        await openRulesAsOwner(page)
        await page.keyboard.press('n')
        await expect(nameInput(page)).toBeFocused()
        await page.keyboard.type('typed without clicking')
        await expect(nameInput(page)).toHaveValue('typed without clicking')

        // Work that is not saved does not go away without a question
        await page.keyboard.press('Escape')
        const ask = page.getByRole('dialog', { name: 'Discard changes?' })
        await button(ask, 'Keep editing').click()
        await expect(nameInput(page)).toHaveValue('typed without clicking')
        await page.keyboard.press('Escape')
        await button(ask, 'Discard').click()
        await expect(builder(page)).toHaveCount(0)
    })

    test('editing an existing rule does not steal focus', async ({ page }) => {
        await openRulesAsOwner(page)
        const name = 'Edit focus'
        await createManualRule(page, name)
        await chooseInMenu(page, name, 'Edit')
        await expect(page.getByRole('dialog', { name: 'Edit rule' })).toBeVisible()
        await expect(nameInput(page)).toHaveValue(name)
        await expect(nameInput(page)).not.toBeFocused()
    })

    // `toBeVisible` is also true for a button that is cut off, so these ask for the viewport
    test('the footer stays reachable when the error list is long', async ({ page }) => {
        await openRulesAsOwner(page)
        await page.setViewportSize({ width: 1280, height: 600 })
        await newRule(page)
        await save(page).click()
        await expect(
            page.getByText('Please fix the following errors:', { exact: true })
        ).toBeInViewport()
        await expect(save(page)).toBeInViewport({ ratio: 1 })
        const cancel = button(builder(page), 'Cancel')
        await expect(cancel).toBeInViewport({ ratio: 1 })
        await cancel.click()
        await expect(builder(page)).toHaveCount(0)
    })

    test('IF and THEN render disabled until a trigger is chosen', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await expect(page.getByText('IF', { exact: true })).toBeVisible()
        await expect(page.getByText('THEN', { exact: true })).toBeVisible()
        await expect(page.getByText('Choose a trigger first').first()).toBeVisible()
        await expect(button(page, 'add action')).toBeDisabled()

        await pickTrigger(page, 'core:manual')
        await expect(page.getByText('This trigger has no fields to filter on')).toBeVisible()
        await expect(page.getByText('Choose a trigger first')).toHaveCount(0)
        await expect(button(page, 'add action')).toBeEnabled()
    })

    test('a record trigger offers a ready condition row that need not be filled', async ({
        page,
    }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        const name = 'Ready condition'
        await nameInput(page).fill(name)
        await pickTrigger(page, 'core:user-added')
        await expect(page.getByTestId('condition-row')).toHaveCount(1)
        await expect(button(page, 'add OR group')).toBeVisible()
        await addAction(page, 'core:notify')
        await param(page, 'title').fill('Welcome')

        // The builder refuses a personal rule with it, and sends nothing. `rules-guard.test.ts` has the same for the
        // server.
        await save(page).click()
        const refusal = 'Only a rule of the organization can use this trigger.'
        await expect(builder(page)).toContainText(refusal)
        await page.getByTestId('rule-scope-org').click()
        // Before the next save: the person did what the error says
        await expect(builder(page)).not.toContainText(refusal)
        await saveRule(page)
        // The list on the screen has the other rules
        await expect(page.getByText('You find it in the rules of the organization.')).toBeVisible()
        await expect(row(page, name)).toHaveCount(0)
        await page.getByTestId('rules-tab-org').click()
        await expect(row(page, name)).toBeVisible()
    })

    test('conditions stay after a save, and the test shows what they match', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        const name = 'With conditions'
        await nameInput(page).fill(name)
        await pickTrigger(page, 'core:user-added')
        // Nobody owns a new user, so a personal rule would never run
        const notice = page.getByText('A personal rule with this trigger never runs.')
        await expect(notice).toBeVisible()
        await page.getByTestId('rule-scope-org').click()
        await expect(notice).toHaveCount(0)
        await button(page, /^Field: /).click()
        await page.getByTestId('condition-field-option-name').click()
        await button(page, /^Operator: /).click()
        await page.getByRole('menuitem', { name: 'contains', exact: true }).click()
        await page.getByRole('textbox', { name: 'Condition value' }).fill('Collaborator')

        // Each button of the builder has its key, also with the focus in a field
        await page.keyboard.press('ControlOrMeta+Enter')
        await expect(builder(page)).toContainText(/Matched 1 of the last \d+/)

        await addAction(page, 'core:notify')
        await param(page, 'title').fill('Welcome')
        // Another width, such as a tablet that turns, keeps the draft in both directions
        const wide = page.viewportSize()
        if (wide === null) throw new Error('the page has no fixed size')
        await page.setViewportSize(PHONE)
        await expect(nameInput(page)).toHaveValue(name)
        await page.setViewportSize(wide)
        await expect(nameInput(page)).toHaveValue(name)
        await param(page, 'title').focus()
        await page.keyboard.press('ControlOrMeta+s')
        await expect(builder(page)).toHaveCount(0)
        await page.getByTestId('rules-tab-org').click()
        await chooseInMenu(page, name, 'Edit')
        await expect(page.getByRole('textbox', { name: 'Condition value' })).toHaveValue(
            'Collaborator'
        )
    })

    test('a member sees the organization rules and cannot change them', async ({
        page,
        newMember,
    }) => {
        const { email, password } = await newMember('member')
        await loginAs(page, email, password)
        await openRules(page)
        // Each member has rules of their own, without the triggers that only the organization can use
        await newRule(page)
        await button(page, /^Trigger: /).click()
        await expect(page.getByTestId('trigger-option-core:manual')).toBeVisible()
        await expect(page.getByTestId('trigger-option-core:user-added')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await button(builder(page), 'Cancel').click()
        await page.getByTestId('rules-tab-org').click()
        const shared = row(page, 'Seeded organization rule')
        await expect(shared).toBeVisible()
        await expect(shared.getByTestId('rule-runs-as')).toHaveText('Runs as Test User')
        // Its trigger, and not its condition and its actions
        await expect(shared.getByText('A user joins', { exact: true })).toBeVisible()
        await expect(page.getByTestId('rule-new')).toHaveCount(0)
        await expect(shared.getByRole('switch')).toHaveCount(0)
        await expect(shared.getByRole('button')).toHaveCount(0)
    })

    test('the signing secret is not shown again', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        const name = 'With a webhook'
        const secret = 'a-secret-of-the-test'
        await nameInput(page).fill(name)
        await pickTrigger(page, 'core:manual')
        await addAction(page, 'core:post-webhook')
        await param(page, 'url').fill('https://example.com/hook')
        const input = page.getByTestId('rule-param-secret').locator('input')
        await input.fill(secret)
        await saveRule(page)

        await chooseInMenu(page, name, 'Edit')
        const placeholder = 'Saved. Enter a new one to replace it.'
        await expect(input).toHaveAttribute('placeholder', placeholder)
        await expect(input).toHaveValue('')
        expect(await page.content()).not.toContain(secret)

        // Another change keeps it
        await nameInput(page).fill(`${name} 2`)
        await saveRule(page)
        await chooseInMenu(page, `${name} 2`, 'Edit')
        await expect(input).toHaveAttribute('placeholder', placeholder)

        await button(page, 'Remove the saved one').click()
        await saveRule(page)
        await chooseInMenu(page, `${name} 2`, 'Edit')
        await expect(input).toBeVisible()
        await expect(input).not.toHaveAttribute('placeholder', placeholder)
    })

    // The order after a reload. The movement of the row is a known defect of the list (G52), so it is not looked at.
    test('a dropped rule keeps its place after a reload', async ({ page, newMember }) => {
        const saves = watchSaves(page)
        const { email, password } = await newMember('member')
        await loginAs(page, email, password)
        await openRules(page)
        for (const name of ['First', 'Second', 'Third']) await createManualRule(page, name)
        const names = () => rows(page).allInnerTexts()
        const order = async () => (await names()).map(text => text.trim().split('\n')[0])
        await expect.poll(order).toEqual(['First', 'Second', 'Third'])

        const handle = page.getByLabel('Drag to move Third')
        // `hover` waits until the builder, which still fades out, does not cover the handle
        await handle.hover()
        const from = await boxOf(handle)
        const to = await boxOf(row(page, 'First'))
        await page.mouse.down()
        // A move of more than 10 px before the drag starts would end it. The lifted copy of the row also has the handle.
        await expect(handle).toHaveCount(2)
        await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 12 })
        await page.mouse.up()
        await expect.poll(order).toEqual(['Third', 'First', 'Second'])
        // The new order is the one write of this test with more than one row. It shows before the server has it.
        await expect.poll(() => saves.some(save => JSON.parse(save).length > 1)).toBe(true)
        await page.reload()
        await expect.poll(order).toEqual(['Third', 'First', 'Second'])

        // The same without a drag
        const before = saves.length
        await button(page, 'Move Third down').click()
        await expect.poll(order).toEqual(['First', 'Third', 'Second'])
        await expect.poll(() => saves.length).toBeGreaterThan(before)
    })

    // The server refuses a write whose checks take too long, such as a new order of very many rules
    test('a new order that the server has no time for says so, and the old order is back', async ({
        page,
        newMember,
    }) => {
        const writes = await holdWrites(page)
        const { email, password } = await newMember('member')
        await loginAs(page, email, password)
        await openRules(page)
        for (const name of ['First', 'Second']) await createManualRule(page, name)
        const order = async () =>
            (await rows(page).allInnerTexts()).map(text => text.trim().split('\n')[0])
        await expect.poll(order).toEqual(['First', 'Second'])

        writes.start()
        await button(page, 'Move Second up').click()
        await expect.poll(order).toEqual(['Second', 'First'])
        await writes.refuse('hook_timeout')

        await expect(page.getByText('The server took too long and changed nothing.')).toBeVisible()
        await expect.poll(order).toEqual(['First', 'Second'])
    })

    // The server refuses conditions that it cannot read, so no test can store them. The page sees those of the rule with a
    // `match` of a later version here, and the server gets the real one back
    test('conditions that the builder cannot show stay at a save, until they are replaced', async ({
        page,
        newMember,
    }) => {
        const [stored, later] = ['"match":"all"', '"match":"later"']
        const writes: string[] = []
        await page.routeWebSocket('**/ws', socket => {
            const server = socket.connectToServer()
            server.onMessage(message => socket.send(String(message).replaceAll(stored, later)))
            socket.onMessage(message => {
                const text = String(message)
                if (JSON.parse(text).t === 'write') writes.push(text)
                server.send(text.replaceAll(later, stored))
            })
        })
        const { email, password } = await newMember('member')
        await loginAs(page, email, password)
        await openRules(page)
        await createManualRule(page, 'Later')
        // From the server, and not the row that this page wrote
        await page.reload()
        await expect(row(page, 'Later')).toBeVisible()

        const replace = page.getByTestId('rule-replace-conditions')
        await chooseInMenu(page, 'Later', 'Edit')
        await expect(replace).toBeVisible()
        writes.length = 0
        await nameInput(page).fill('Renamed')
        await saveRule(page)
        await expect(row(page, 'Renamed')).toBeVisible()
        expect(writes).toHaveLength(1)
        expect(writes[0]).not.toContain(stored)

        await chooseInMenu(page, 'Renamed', 'Edit')
        await replace.click()
        await expect(replace).toHaveCount(0)
        await saveRule(page)
        expect(writes).toHaveLength(2)
        expect(writes[1]).toContain(stored)
    })

    test('PickMenu: arrow keys, Enter and Escape', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await pickTrigger(page, 'core:schedule')
        const picker = page.getByTestId('rule-schedule-preset')
        const hour = page.getByTestId('rule-schedule-preset-hour')
        const day = page.getByTestId('rule-schedule-preset-day')
        expect((await layoutSizeOf(picker)).height).toBeGreaterThanOrEqual(44)

        await picker.focus()
        await page.keyboard.press('Enter')
        await expect(hour).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(hour).toHaveCount(0)
        await expect(picker).toBeFocused()
        // Escape closed the menu, not the builder
        await expect(builder(page)).toBeVisible()

        await page.keyboard.press('Enter')
        await expect(hour).toBeVisible()
        await page.keyboard.press('Home')
        await expect(hour).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(day).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(picker).toHaveAccessibleName('Schedule: Every day at 8:00')
        await expect(page.getByTestId('rule-schedule')).toHaveValue('0 8 * * *')
    })

    test('the menu of the records: search, arrow keys and Enter', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await pickTrigger(page, 'core:user-added')
        await addAction(page, 'core:apply-label')
        const picker = button(page.getByTestId('rule-param-label'), /^Label: /)
        await picker.click()
        const search = page.getByRole('textbox', { name: 'Search' })
        await expect(search).toBeFocused()
        await expect(page.getByRole('menuitem')).toHaveText(['Seeded blue', 'Seeded green'])
        // Each word can be anywhere in the name
        await search.fill('green seed')
        await expect(page.getByRole('menuitem')).toHaveText(['Seeded green'])
        await page.keyboard.press('ArrowDown')
        await expect(page.getByRole('menuitem')).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(picker).toHaveAccessibleName('Label: Seeded green')
        await expect(picker).toBeFocused()
    })

    test('a bad cron shows "Enter a valid schedule" on the schedule field', async ({ page }) => {
        await openRulesAsOwner(page)
        await newRule(page)
        await nameInput(page).fill('Bad schedule')
        await pickTrigger(page, 'core:schedule')
        await addAction(page, 'core:notify')
        await param(page, 'title').fill('t')
        const schedule = page.getByTestId('rule-schedule')
        await schedule.fill('61 * * * *')
        await save(page).click()
        // At the field, and not only in the list above the buttons
        await expect(schedule.locator('..')).toContainText('Enter a valid schedule')
        await schedule.fill('0 * * * *')
        await saveRule(page)
    })

    test('the help finds the topic of the rules, and shows it', async ({ page }) => {
        await login(page)
        await page.getByTestId('nav-help').click()
        await page.getByPlaceholder('Search help topics').fill('automation')
        await helpTopicLink(page, 'rules').click()
        await expect(page.getByText('A rule waits for something that happens')).toBeVisible()
    })

    test('at 390x844: make a rule, run it and read its history', async ({ page }) => {
        await openRulesAsOwner(page)
        await page.setViewportSize(PHONE)
        const name = 'From a phone'
        await createManualRule(page, name)
        const menu = await layoutSizeOf(row(page, name).getByTestId('rule-row-menu'))
        expect(menu.width).toBeGreaterThan(0)
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBeLessThanOrEqual(PHONE.width)

        await chooseInMenu(page, name, 'Run now')
        await expect(row(page, name).getByTestId('rule-last-run')).toContainText('Ran')
        await chooseInMenu(page, name, 'Run history')
        await expect(history(page).getByTestId('rule-run')).toContainText('Matched')
        await button(history(page), 'Close').click()
        await expect(history(page)).toHaveCount(0)

        // Only a rule of the organization can use the rights of another person
        await expect(row(page, name).getByTestId('rule-runs-as')).toHaveCount(0)
        await page.getByTestId('rules-tab-org').click()
        const runsAs = row(page, 'Seeded organization rule').getByTestId('rule-runs-as')
        await expect(runsAs).toHaveText('Runs as Test User')
        await runsAs.scrollIntoViewIfNeeded()
        await expect(runsAs).toBeInViewport({ ratio: 1 })
    })
})
