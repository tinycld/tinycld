// What a feature package gives to the screens of core: triggers and actions for the rules, and the editor of the labels of
// the classifier. The package is `automationstub`, which `pnpm run e2e` links into packages/. It has no screen for its
// records, so a button on its settings screen adds one with a function of the package.
// The server of the specs has no key for the classifier, so no label is given here: `package-entry.test.ts` covers that.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import {
    login,
    loginAs,
    openSettingsItem,
    PHONE,
    settingsLink,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'
import {
    addAction,
    button,
    chooseInMenu,
    expectOffered,
    newRule,
    param,
    ruleRow,
    saveRule,
} from './rules-helpers'

const LABELS = ['Gizmo labels', 'automationstub'] as const

const editor = (page: Page) => page.getByTestId('gizmo-labels')
const nameOf = (page: Page, index: number) => page.getByTestId(`gizmo-labels-row-${index}-name`)
const whenOf = (page: Page, index: number) => page.getByTestId(`gizmo-labels-row-${index}-rule`)
const rowButton = (page: Page, index: number, action: 'up' | 'down' | 'remove') =>
    page.getByTestId(`gizmo-labels-row-${index}-${action}`)
const addLabel = (page: Page) => page.getByTestId('gizmo-labels-add')
const save = (page: Page) => page.getByTestId('gizmo-labels-save')

/** The names in the fields, from the top. */
async function expectNames(page: Page, names: string[]) {
    for (const [index, name] of names.entries()) await expect(nameOf(page, index)).toHaveValue(name)
    await expect(nameOf(page, names.length)).toHaveCount(0)
}

/** The save ended, and the form has no change. */
async function saveAll(page: Page) {
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    // Both in one check: during the save the button is disabled too, with the text "Saving…"
    await expect(save(page).filter({ hasText: /^Save$/ })).toBeDisabled()
}

async function chooseSizes(page: Page) {
    await page.getByTestId('gizmo-labels-preset').click()
    await page.getByTestId('gizmo-labels-preset-sizes').click()
    await expectNames(page, ['Small', 'Large', 'Broken'])
}

async function fillRow(page: Page, index: number, name: string) {
    await nameOf(page, index).fill(name)
    await whenOf(page, index).fill(`It is ${name}.`)
}

interface Account {
    email: string
    password: string
}

async function openLabels(page: Page, { email, password }: Account) {
    await loginAs(page, email, password)
    await openSettingsItem(page, ...LABELS)
    await expect(editor(page)).toBeVisible()
}

/** The three labels of the preset, saved. */
async function openWithSizes(page: Page, account: Account) {
    await openLabels(page, account)
    await chooseSizes(page)
    await saveAll(page)
}

/** The same person on a second device. */
async function openSecondDevice(page: Page, account: Account) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    const context = await browser.newContext()
    const other = await context.newPage()
    await openLabels(other, account)
    return { page: other, close: () => context.close() }
}

/** The owner turns the app off, or on again, in Settings → Apps. */
async function pressApp(page: Page, isShown: boolean) {
    await openSettingsItem(page, 'Apps')
    const card = page.getByRole('checkbox', { name: 'Automation Stub', exact: true })
    await expect(card).toBeChecked({ checked: !isShown })
    await card.click()
    await expect(card).toBeChecked({ checked: isShown })
    await expect(page.getByTestId('nav-automationstub')).toHaveCount(isShown ? 1 : 0)
}

test.describe('the rules', () => {
    // A phone uses the same menus and the same list
    test('an app that is turned off gives nothing to a new rule, and its old rules still run', async ({
        page,
        startSecondServer,
    }) => {
        // A server of its own: the other specs need the app
        const { url } = await startSecondServer()
        await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, { startAt: url })
        await openSettingsItem(page, 'Rules')
        await newRule(page, 'On a gizmo', 'automationstub:gizmo-added')
        await addAction(page, 'automationstub:rename-gizmo')
        await param(page, 'title').getByRole('textbox').fill('Seen')
        await saveRule(page)
        // The only way to add a gizmo while the settings of the app are closed too
        await newRule(page, 'Make a gizmo', 'core:manual')
        await addAction(page, 'automationstub:add-gizmo')
        await param(page, 'title').getByRole('textbox').fill('Raw')
        await param(page, 'owner').getByRole('button').first().click()
        await page.getByRole('menuitem', { name: 'Test User', exact: true }).click()
        await saveRule(page)
        const sign = 'An app of this rule is turned off. This does not stop the rule.'
        await expect(page.getByText(sign)).toHaveCount(0)

        await pressApp(page, false)
        await openSettingsItem(page, 'Rules')
        const old = ruleRow(page, 'On a gizmo')
        await expect(old).toContainText('A gizmo is added · Rename the gizmo')
        await expect(old).toContainText(sign)
        await expect(ruleRow(page, 'Make a gizmo')).toContainText(sign)
        await expectOffered(page, 'automationstub:add-gizmo', false)

        await chooseInMenu(page, 'On a gizmo', 'Edit')
        const builder = page.getByTestId('rule-builder')
        await expect(builder).toContainText('A gizmo is added (automationstub)')
        await expect(builder).toContainText('Rename the gizmo')
        await expect(param(page, 'title').getByRole('textbox')).toHaveValue('Seen')
        await param(page, 'title').getByRole('textbox').fill('Seen again')
        await page.getByTestId('rule-name').fill('Changed later')
        await saveRule(page)

        await chooseInMenu(page, 'Make a gizmo', 'Run now')
        await expect(ruleRow(page, 'Changed later').getByTestId('rule-last-run')).toContainText(
            'Ran'
        )
        await chooseInMenu(page, 'Changed later', 'Run history')
        const run = page.getByTestId('run-history').getByTestId('rule-run')
        await expect(run).toContainText('Title: Raw')
        await expect(run.getByTestId('run-result-ok')).toContainText('Rename the gizmo')
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('run-history')).toHaveCount(0)

        await pressApp(page, true)
        await openSettingsItem(page, 'Rules')
        await expect(ruleRow(page, 'Changed later')).toBeVisible()
        await expect(page.getByText(sign)).toHaveCount(0)
        await expectOffered(page, 'automationstub:add-gizmo', true)
    })

    test('the menus have a group for the package, after the one of core', async ({ page }) => {
        await login(page)
        await openSettingsItem(page, 'Rules')
        await page.getByTestId('rule-new').click()
        await button(page, /^Trigger: /).click()
        await expect(page.getByTestId('trigger-group-automationstub')).toBeVisible()
        const groups = await page
            .locator('[data-testid^="trigger-group-"]:visible')
            .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')))
        // Another package can be there too: `rules.spec.ts` covers the order of all the groups
        expect(groups[0]).toBe('trigger-group-core')
        expect(groups).toContain('trigger-group-automationstub')
        await page.getByTestId('trigger-option-automationstub:gizmo-added').click()

        await button(page, 'add action').click()
        await expect(page.getByTestId('action-option-automationstub:rename-gizmo')).toBeVisible()
        await expect(page.getByTestId('action-option-automationstub:add-gizmo')).toBeVisible()
    })

    // The bell that shows the notification is not built, so the history says that the action was done
    for (const { size, viewport } of [
        { size: 'wide', viewport: undefined },
        { size: 'phone', viewport: PHONE },
    ]) {
        test(`a rule on a gizmo sends a notification (${size})`, async ({ page, newMember }) => {
            if (viewport) await page.setViewportSize(viewport)
            const { email, password } = await newMember()
            await loginAs(page, email, password)
            await openSettingsItem(page, 'Rules')
            await page.getByTestId('rule-new').click()
            await page.getByTestId('rule-name').fill('Tell me')
            await button(page, /^Trigger: /).click()
            await page.getByTestId('trigger-option-automationstub:gizmo-added').click()
            await button(page, 'add action').click()
            await page.getByTestId('action-option-core:notify').click()
            await page.getByTestId('rule-param-title').getByRole('textbox').fill('New: {{title}}')
            await page.getByTestId('rule-builder-save').click()
            await expect(page.getByTestId('rule-builder')).toHaveCount(0)

            await page.getByTestId('settings-back').click()
            await settingsLink(page, ...LABELS).click()
            await page.getByTestId('gizmo-add').click()
            await expect(page.getByText('The gizmo is there.')).toBeVisible()
            await page.getByTestId('settings-back').click()
            await settingsLink(page, 'Rules').click()

            const row = page.getByTestId('rule-row').filter({ hasText: 'Tell me' })
            await expect(row).toContainText('A gizmo is added · Send me a notification')
            await expect(row.getByTestId('rule-last-run')).toContainText('Ran')
            await row.getByTestId('rule-row-menu').click()
            await page.getByRole('menuitem', { name: 'Run history', exact: true }).click()
            const run = page.getByTestId('run-history').getByTestId('rule-run')
            await expect(run).toHaveCount(1)
            await expect(run).toContainText('Title: A new gizmo')
            await expect(run.getByTestId('run-result-ok')).toContainText('Send me a notification')
        })
    }
})

test.describe('the labels of the classifier', () => {
    test('says that the classifier is off', async ({ page, newMember }) => {
        await openLabels(page, await newMember())
        await expect(page.getByTestId('gizmo-classifier')).toHaveText(
            'The classifier is off, so no gizmo gets a label.'
        )
    })

    test('says that the classifier is on, and nothing before it knows', async ({
        page,
        newMember,
    }) => {
        const asked = Promise.withResolvers<void>()
        const known = Promise.withResolvers<void>()
        await page.routeWebSocket('**/ws', socket => {
            const server = socket.connectToServer()
            socket.onMessage(async message => {
                const { t, id, name } = JSON.parse(String(message))
                if (t !== 'call' || name !== 'core.classifierStatus') {
                    server.send(message)
                    return
                }
                asked.resolve()
                await known.promise
                const value = { available: true, state: 'ok', hasKey: true }
                socket.send(JSON.stringify({ t: 'callResult', id, ok: true, value }))
            })
        })
        await openLabels(page, await newMember())
        await asked.promise
        await expect(page.getByTestId('gizmo-classifier')).toHaveCount(0)
        known.resolve()
        await expect(page.getByTestId('gizmo-classifier')).toHaveText('New gizmos get a label.')
    })

    for (const { size, viewport } of [
        { size: 'wide', viewport: undefined },
        { size: 'phone', viewport: PHONE },
    ]) {
        test(`a preset, a new row, a move and a removal stay after a reload (${size})`, async ({
            page,
            newMember,
        }) => {
            if (viewport) await page.setViewportSize(viewport)
            await openLabels(page, await newMember())
            await chooseSizes(page)

            await addLabel(page).click()
            await expect(nameOf(page, 3)).toBeFocused()
            await fillRow(page, 3, 'Heavy')

            // The typed text goes with its row, and the focus stays on the button
            await rowButton(page, 3, 'up').click()
            await expectNames(page, ['Small', 'Large', 'Heavy', 'Broken'])
            await expect(whenOf(page, 2)).toHaveValue('It is Heavy.')
            await expect(rowButton(page, 2, 'up')).toBeFocused()

            // The row that takes the place of the removed one gets the focus
            await rowButton(page, 1, 'remove').click()
            await expectNames(page, ['Small', 'Heavy', 'Broken'])
            await expect(rowButton(page, 1, 'remove')).toBeFocused()

            await saveAll(page)
            await page.reload()
            await expectNames(page, ['Small', 'Heavy', 'Broken'])
            await expect(whenOf(page, 1)).toHaveValue('It is Heavy.')
            await expect(save(page)).toBeDisabled()
        })
    }

    test('the focus goes to "Add label" after the last row is gone', async ({
        page,
        newMember,
    }) => {
        await openLabels(page, await newMember())
        await chooseSizes(page)
        await rowButton(page, 2, 'remove').click()
        // The last row has no row below it, so the one above gets the focus
        await expect(rowButton(page, 1, 'remove')).toBeFocused()
        await rowButton(page, 1, 'remove').click()
        await expect(rowButton(page, 0, 'remove')).toBeFocused()
        await rowButton(page, 0, 'remove').click()
        await expectNames(page, [])
        await expect(addLabel(page)).toBeFocused()
    })

    test('two rows cannot have one name, and two names can change places', async ({
        page,
        newMember,
    }) => {
        await openWithSizes(page, await newMember())
        await nameOf(page, 0).fill('large')
        await save(page).click()
        await expect(page.getByText('Another label has this name', { exact: true })).toBeVisible()

        await nameOf(page, 0).fill('Large')
        await nameOf(page, 1).fill('Small')
        await saveAll(page)
        await page.reload()
        await expectNames(page, ['Large', 'Small', 'Broken'])
        // Only the names changed places
        await expect(whenOf(page, 0)).toHaveValue('It fits in a hand.')
    })

    test('a name that the user types during a save stays, and is a change', async ({
        page,
        newMember,
    }) => {
        const writes = await holdWrites(page)
        await openWithSizes(page, await newMember())
        await nameOf(page, 0).fill('Tiny')
        writes.start()
        await save(page).click()
        await writes.arrived()
        await expect(save(page)).toHaveText('Saving…')
        await nameOf(page, 1).fill('Huge')
        writes.stop()
        await writes.accept()

        await expect(save(page)).toHaveText('Save')
        await expect(save(page)).toBeEnabled()
        await expectNames(page, ['Tiny', 'Huge', 'Broken'])
        await saveAll(page)
        await page.reload()
        await expectNames(page, ['Tiny', 'Huge', 'Broken'])
    })

    test('asks before it lets go of typed labels', async ({ page, newMember }) => {
        await openLabels(page, await newMember())
        await addLabel(page).click()
        await fillRow(page, 0, 'Heavy')
        const question = page.getByRole('dialog').filter({ hasText: 'Discard changes?' })
        const keep = async () => {
            await button(page, 'Keep editing').click()
            await expect(question).toHaveCount(0)
            await expect(whenOf(page, 0)).toHaveValue('It is Heavy.')
        }

        await page.getByTestId('settings-back').click()
        await expect(question).toBeVisible()
        await keep()

        // The Back of the browser
        await page.evaluate(() => window.history.back())
        await expect(question).toBeVisible()
        await keep()

        await page.getByTestId('settings-back').click()
        await button(page, 'Discard').click()
        await expect(page.getByTestId('settings-index')).toBeVisible()

        // Nothing of it was saved, and after a save there is no question
        await settingsLink(page, ...LABELS).click()
        await expectNames(page, [])
        await chooseSizes(page)
        await saveAll(page)
        await page.getByTestId('settings-back').click()
        await expect(page.getByTestId('settings-index')).toBeVisible()
        await expect(question).toHaveCount(0)
    })

    test('a move during a save goes on when the save ends well, and asks when it does not', async ({
        page,
        newMember,
    }) => {
        const writes = await holdWrites(page)
        await openLabels(page, await newMember())
        await chooseSizes(page)
        const questions = page.getByRole('dialog')
        const saving = questions.filter({ hasText: 'Leave during the save?' })
        const saveAndLeave = async () => {
            await save(page).click()
            await writes.arrived()
            await page.getByTestId('settings-back').click()
            await expect(saving).toBeVisible()
        }

        writes.start()
        await saveAndLeave()
        await writes.refuse('conflict')
        await expect(questions.filter({ hasText: 'Discard changes?' })).toBeVisible()
        await button(page, 'Keep editing').click()
        await expectNames(page, ['Small', 'Large', 'Broken'])

        await saveAndLeave()
        writes.stop()
        await writes.accept()
        await expect(page.getByTestId('settings-index')).toBeVisible()
        await expect(questions).toHaveCount(0)
        await settingsLink(page, ...LABELS).click()
        await expectNames(page, ['Small', 'Large', 'Broken'])
    })

    test('a row that is removed here while another device changes it goes away', async ({
        page,
        newMember,
    }) => {
        const account = await newMember()
        await openWithSizes(page, account)
        const other = await openSecondDevice(page, account)
        await expectNames(other.page, ['Small', 'Large', 'Broken'])

        // Not saved here, so this form does not follow the other device any more
        await rowButton(page, 2, 'remove').click()
        await nameOf(other.page, 2).fill('In parts')
        await nameOf(other.page, 0).fill('Tiny')
        await saveAll(other.page)
        await expectNames(page, ['Small', 'Large'])

        await saveAll(page)
        // The save keeps the name that the other device gave to another row
        await expectNames(other.page, ['Tiny', 'Large'])
        await page.reload()
        await expectNames(page, ['Tiny', 'Large'])
        await other.close()
    })
})
