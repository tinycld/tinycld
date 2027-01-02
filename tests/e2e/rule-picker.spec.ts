// A param and a condition that name a record of a package: the builder keeps the id and shows the name, which the package
// says how to read (`client/record-pickers.ts` of `automationstub`). The seed `test-picker` of that package has the gizmos.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem, PHONE } from './helpers'
import {
    addAction,
    button,
    chooseInMenu,
    newRule,
    param,
    ruleBuilder,
    ruleRow,
    saveRule,
} from './rules-helpers'

test.use({ seedEnv: 'test-picker' })

const TRIGGER = 'automationstub:gizmo-paired'
// An id of a record, as the client and the seed make them
const ANY_ID = /[0-9A-Z]{26}/

const value = (page: Page) => button(ruleBuilder(page), /^Condition value: /)
const gizmo = (page: Page) => button(param(page, 'gizmo'), /^Gizmo: /)
const search = (page: Page) => page.getByRole('textbox', { name: 'Search' })

async function openRules(page: Page) {
    await login(page)
    await openSettingsItem(page, 'Rules')
}

/** A rule with no condition has one row ready. */
async function chooseTwinField(page: Page) {
    await button(ruleBuilder(page), /^Field: /).click()
    await page.getByTestId('condition-field-option-twin').click()
}

/** The menu has only the gizmos that the person reads and that are not shared, by title. */
async function pick(page: Page, picker: Locator, term: string, title: string) {
    await picker.click()
    await expect(page.getByRole('menuitem')).toHaveText(['Alpha gizmo', 'Beta gizmo'])
    await search(page).fill(term)
    await page.getByRole('menuitem', { name: title, exact: true }).click()
}

for (const { size, viewport } of [
    { size: 'wide', viewport: undefined },
    { size: 'phone', viewport: PHONE },
]) {
    test(`picks a gizmo by its title for a condition and for a param (${size})`, async ({
        page,
    }) => {
        if (viewport) await page.setViewportSize(viewport)
        await openRules(page)
        const name = `Picks by title ${size}`
        await newRule(page, name, TRIGGER)
        await chooseTwinField(page)
        await pick(page, value(page), 'bet', 'Beta gizmo')
        await expect(value(page)).toHaveAccessibleName('Condition value: Beta gizmo')
        await addAction(page, 'automationstub:follow-gizmo')
        await pick(page, gizmo(page), 'alpha gizmo', 'Alpha gizmo')
        await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Alpha gizmo')
        await saveRule(page)

        // The rule has the ids, and the builder shows the titles
        await page.reload()
        await chooseInMenu(page, name, 'Edit')
        await expect(value(page)).toHaveAccessibleName('Condition value: Beta gizmo')
        await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Alpha gizmo')
        await expect(ruleBuilder(page)).not.toContainText(ANY_ID)
    })
}

test('picks a gizmo with the keyboard', async ({ page }) => {
    await openRules(page)
    await newRule(page, 'Picks with keys', TRIGGER)
    await chooseTwinField(page)
    // Disabled while the picker of the package loads: a key does nothing there
    await expect(value(page)).toBeEnabled()
    await value(page).focus()
    await page.keyboard.press('Enter')
    await expect(search(page)).toBeFocused()
    await page.keyboard.type('beta')
    await expect(page.getByRole('menuitem')).toHaveText(['Beta gizmo'])
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(value(page)).toHaveAccessibleName('Condition value: Beta gizmo')
    await expect(value(page)).toBeFocused()
})

test('says that a gizmo of another person is unknown, and keeps it', async ({ page }) => {
    await openRules(page)
    const name = 'Follows a hidden gizmo'
    await chooseInMenu(page, name, 'Edit')
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Unknown record')
    await expect(ruleBuilder(page)).not.toContainText(ANY_ID)
    await expect(ruleBuilder(page)).not.toContainText('Secret gizmo')
    // A save of another part leaves the record as it is
    await page.getByTestId('rule-name').fill('Still follows it')
    await saveRule(page)
    await chooseInMenu(page, 'Still follows it', 'Edit')
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Unknown record')
})

test('says that a gone gizmo is unknown, and takes another one', async ({ page }) => {
    await openRules(page)
    const name = 'Waits for a gone gizmo'
    await chooseInMenu(page, name, 'Edit')
    await expect(value(page)).toHaveAccessibleName('Condition value: Unknown record')
    await expect(ruleBuilder(page)).not.toContainText(ANY_ID)
    await pick(page, value(page), 'alpha', 'Alpha gizmo')
    await saveRule(page)
    await chooseInMenu(page, name, 'Edit')
    await expect(value(page)).toHaveAccessibleName('Condition value: Alpha gizmo')
})

test('shows at the field that the server refused the record', async ({ page }) => {
    const NEVER = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
    let chosen = ''
    // The gizmo goes away between the choice and the save: the write names one that no server has
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        server.onMessage(message => socket.send(message))
        socket.onMessage(message => {
            const text = String(message)
            const isWrite = chosen !== '' && JSON.parse(text).t === 'write'
            server.send(isWrite ? text.replaceAll(chosen, NEVER) : message)
        })
    })
    await openRules(page)
    await newRule(page, 'Refused record', TRIGGER)
    await addAction(page, 'automationstub:follow-gizmo')
    await gizmo(page).click()
    const option = page.getByRole('menuitem', { name: 'Beta gizmo', exact: true })
    const testId = (await option.getAttribute('data-testid')) ?? ''
    await option.click()
    chosen = testId.replace('record-option-', '')
    await page.getByTestId('rule-builder-save').click()
    await expect(param(page, 'gizmo')).toContainText('This record is not available.')
    await expect(ruleBuilder(page)).toBeVisible()
})

test('offers "Try again" when the list of the package does not load', async ({ page }) => {
    let fails = true
    // A built file has no name to match, so this finds the one of the pickers by a text in it
    await page.route('**/assets/*.js', async route => {
        const response = await route.fetch()
        if (fails && (await response.text()).includes('Twin of ')) {
            fails = false
            return route.abort()
        }
        return route.fulfill({ response })
    })
    await openRules(page)
    await newRule(page, 'Loads again', TRIGGER)
    await addAction(page, 'automationstub:follow-gizmo')
    await button(param(page, 'gizmo'), 'Try again').click()
    await pick(page, gizmo(page), 'beta', 'Beta gizmo')
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Beta gizmo')
})

// What the client of a server without the package gets: a catalog with no trigger and no action of it
async function removeFromCatalog(page: Page, pkg: string) {
    const asked = new Set<string>()
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id, name } = JSON.parse(String(message))
            if (t === 'call' && name === 'core.automationCatalog') asked.add(id)
            server.send(message)
        })
        server.onMessage(message => {
            const answer = JSON.parse(String(message))
            if (answer.t !== 'callResult' || !asked.has(answer.id)) {
                socket.send(message)
                return
            }
            const kept = (parts: { pkg: string }[]) => parts.filter(part => part.pkg !== pkg)
            const { triggers, actions } = answer.value
            const value = { triggers: kept(triggers), actions: kept(actions) }
            socket.send(JSON.stringify({ ...answer, value }))
        })
    })
}

test('leaves a rule of a removed package readable', async ({ page }) => {
    await removeFromCatalog(page, 'automationstub')
    await openRules(page)
    const name = 'Waits for a gone gizmo'
    // The test before this one can have saved another value. Each one is an id
    const row = ruleRow(page, name)
    await expect(row).toContainText('needs automationstub')
    await expect(row).toContainText(`${TRIGGER} · 1 condition`)
    await chooseInMenu(page, name, 'Edit')
    await expect(ruleBuilder(page)).toContainText(TRIGGER)
    await expect(ruleBuilder(page)).toContainText('twin is Unknown record')
    await expect(ruleBuilder(page)).not.toContainText(ANY_ID)
})
