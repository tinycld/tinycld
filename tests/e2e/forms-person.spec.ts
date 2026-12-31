// The Person field and the Person column of a record form. The page is `/formsstub` of the fixture package: its widgets
// have the built-in field Lead, and the lines of its orders have the built-in column Who.
import type { Locator, Page } from '@playwright/test'
import {
    createOrder,
    openOrder,
    rowIds,
    startOrder,
    uniqueRecord,
} from './forms-helpers'
import { expect, test } from './harness/test'
import {
    findMember,
    login,
    navigateToPackage,
    openMembers,
    PHONE,
    signInAsCollaborator,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
} from './helpers'
import {
    addColumn,
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    properties,
    saveForm,
    watchErrors,
} from './web-forms-helpers'

let errors: string[]

test.beforeEach(({ page }) => {
    errors = watchErrors(page)
})

test.afterEach(() => expect(errors).toEqual([]))

const WIDGET = 'formsstub:widget'

const button = (page: Page, key: string) => page.getByTestId(`form-input-${key}-button`)

/** The rows of an open list. `testID` is that of the input: a field or a cell. */
const options = (page: Page, testID: string) =>
    page.locator(`[role^="menuitem"][data-testid^="${testID}-option-"]`)

const search = (page: Page) => page.getByRole('textbox', { name: 'Search persons' })

/** Opens the list of an input, searches, and takes the person with this email. */
async function choose(page: Page, testID: string, email: string) {
    await page.getByTestId(`${testID}-button`).click()
    await search(page).fill(email)
    await options(page, testID).filter({ hasText: email }).click()
    await expect(search(page)).toHaveCount(0)
}

/** A sheet of a phone goes away in steps: the next open must not find the old one. */
async function closeList(page: Page) {
    await page.keyboard.press('Escape')
    await expect(search(page)).toHaveCount(0)
}

const chip = (page: Page, key: string, name: string) =>
    page.getByTestId(`form-input-${key}`).getByRole('button', { name: `Remove ${name}` })

async function startWidget(page: Page, form: string, name: string) {
    await navigateToPackage(page, 'formsstub')
    await page.getByTestId('formsstub-widget-new').click()
    await page.getByRole('radio', { name: form, exact: true }).click()
    await page.getByTestId('form-input-name').fill(name)
}

async function createWidget(page: Page) {
    await page.getByTestId('formsstub-widget-create').click()
    await expect(page.getByTestId('formsstub-widget-create')).toHaveCount(0)
}

async function openWidget(page: Page, name: string) {
    await page.getByTestId('formsstub-widget-list').getByText(name, { exact: true }).click()
    await expect(page.getByTestId('form-input-name')).toHaveValue(name)
}

/** A widget has no note of a save: a new name in the list says that the server took the write. */
async function saveWidget(page: Page, name: string) {
    await page.getByTestId('form-input-name').fill(name)
    await page.getByTestId('formsstub-widget-save').click()
    await expect(page.getByTestId('formsstub-widget-list')).toContainText(name)
    await expect(page.getByTestId('formsstub-widget-save')).toBeEnabled()
}

const crewRows = async (page: Page) => {
    const ids = await page
        .locator('[data-testid^="form-table-crew-row-"]')
        .evaluateAll(els => els.map(el => el.getAttribute('data-testid') ?? ''))
    return ids.map(id => id.replace('form-table-crew-row-', ''))
}

const crewCell = (row: string) => `form-table-crew-${row}-who`

/**
 * A form of the host Widget with: `reviewer` (one, the current user by default), `helpers` (several), the table `crew`
 * with a Person column, and `mine`, which a rule shows while the current user of the seed is the reviewer.
 */
async function buildForm(page: Page) {
    const name = uniqueRecord('People')
    await openFormsSettings(page, WIDGET)
    await createForm(page, name)
    const [firstPage = ''] = await pageKeys(page)

    await addField(page, firstPage, 'user', 'Reviewer')
    await page.getByTestId('form-default-mode').click()
    await page.getByTestId('form-default-me').click()

    await addField(page, firstPage, 'user', 'Helpers')
    await propControl(page, 'multiple').click()

    await addField(page, firstPage, 'table', 'Crew')
    await addColumn(page, 'user', 'Who')

    await addField(page, firstPage, 'text', 'Mine')
    await propControl(page, 'hidden').click()

    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'reviewer')
    await page.getByTestId('form-cond-value-0-0').getByRole('button').click()
    await page
        .locator('[data-testid^="record-option-"]')
        .filter({ hasText: TEST_USER_NAME })
        .click()
    await expect(page.getByTestId('form-cond-value-0-0')).toContainText(TEST_USER_NAME)
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'mine')
    await pick(page, 'form-action-kind-0-0', 'show')
    await saveForm(page)
    return name
}

async function addCrew(page: Page) {
    const before = await crewRows(page)
    await page.getByTestId('form-table-crew-add').click()
    await expect.poll(async () => (await crewRows(page)).length).toBe(before.length + 1)
    const added = (await crewRows(page)).find(id => !before.includes(id))
    if (added === undefined) throw new Error('no row was added')
    return added
}

/** A person line of an order: the Who column. */
async function addPersonLine(page: Page) {
    const before = await rowIds(page)
    await page.getByTestId('form-table-lines-add-more').click()
    await page.getByTestId('form-table-lines-add-person').click()
    await expect.poll(async () => (await rowIds(page)).length).toBe(before.length + 1)
    const added = (await rowIds(page)).find(id => !before.includes(id))
    if (added === undefined) throw new Error('no line was added')
    return added
}

const LAYOUTS = [
    { layout: 'in a wide window', viewport: undefined },
    { layout: 'on a phone', viewport: PHONE },
]

for (const { layout, viewport } of LAYOUTS) {
    test(`chooses, changes and removes persons, and the names are there again, ${layout}`, async ({
        page,
    }) => {
        await login(page)
        const form = await buildForm(page)
        const name = uniqueRecord('Widget')
        await startWidget(page, form, name)
        if (viewport) await page.setViewportSize(viewport)

        // The default is the current user, and the rule on that person shows the hidden field
        await expect(button(page, 'reviewer')).toHaveText(TEST_USER_NAME)
        await expect(page.getByTestId('form-field-mine')).toBeVisible()
        await choose(page, 'form-input-reviewer', TEST_COLLABORATOR_EMAIL)
        await expect(button(page, 'reviewer')).toHaveText(TEST_COLLABORATOR_NAME)
        await expect(page.getByTestId('form-field-mine')).toHaveCount(0)

        // One person can be none again. The built-in field of the widget is a column
        await choose(page, 'form-input-lead', TEST_USER_EMAIL)
        await button(page, 'lead').click()
        await page.getByRole('menuitem', { name: 'None' }).click()
        await expect(button(page, 'lead')).toHaveText('Choose…')
        await choose(page, 'form-input-lead', TEST_COLLABORATOR_EMAIL)

        // A search that finds nobody
        await button(page, 'helpers').click()
        await search(page).fill('no such person')
        await expect(page.getByText('Nobody found', { exact: true })).toBeVisible()
        await closeList(page)

        await choose(page, 'form-input-helpers', TEST_USER_EMAIL)
        await choose(page, 'form-input-helpers', TEST_COLLABORATOR_EMAIL)
        // A chosen person is not offered again
        await button(page, 'helpers').click()
        await search(page).fill(TEST_USER_EMAIL)
        await expect(page.getByText('Nobody found', { exact: true })).toBeVisible()
        await closeList(page)
        await chip(page, 'helpers', TEST_USER_NAME).click()
        await expect(chip(page, 'helpers', TEST_USER_NAME)).toHaveCount(0)
        await expect(chip(page, 'helpers', TEST_COLLABORATOR_NAME)).toBeVisible()

        const row = await addCrew(page)
        await choose(page, crewCell(row), TEST_COLLABORATOR_EMAIL)
        await createWidget(page)

        await page.reload()
        await openWidget(page, name)
        await expect(button(page, 'reviewer')).toHaveText(TEST_COLLABORATOR_NAME)
        await expect(button(page, 'lead')).toHaveText(TEST_COLLABORATOR_NAME)
        await expect(chip(page, 'helpers', TEST_COLLABORATOR_NAME)).toBeVisible()
        await expect(page.getByTestId(`${crewCell(row)}-button`)).toHaveText(TEST_COLLABORATOR_NAME)

        // Read mode shows the names as text
        await page.getByTestId('formsstub-widget-view').click()
        await expect(page.getByTestId('form-input-reviewer')).toHaveText(TEST_COLLABORATOR_NAME)
        await expect(page.getByTestId('form-input-helpers')).toHaveText(TEST_COLLABORATOR_NAME)
        await expect(page.getByTestId(crewCell(row))).toHaveText(TEST_COLLABORATOR_NAME)
        await page.getByTestId('formsstub-widget-view').click()

        await choose(page, 'form-input-reviewer', TEST_USER_EMAIL)
        await choose(page, crewCell(row), TEST_USER_EMAIL)
        const renamed = uniqueRecord('Changed widget')
        await saveWidget(page, renamed)
        await page.reload()
        await openWidget(page, renamed)
        await expect(button(page, 'reviewer')).toHaveText(TEST_USER_NAME)
        await expect(page.getByTestId(`${crewCell(row)}-button`)).toHaveText(TEST_USER_NAME)
    })

    test(`the Who column of the lines of an order keeps a person, ${layout}`, async ({ page }) => {
        const name = uniqueRecord('Person order')
        await login(page)
        await navigateToPackage(page, 'formsstub')
        if (viewport) await page.setViewportSize(viewport)
        await startOrder(page, name)
        const line = await addPersonLine(page)
        await choose(page, `form-table-lines-${line}-who`, TEST_COLLABORATOR_EMAIL)
        await createOrder(page)

        await page.reload()
        await openOrder(page, name)
        await expect.poll(() => rowIds(page)).toEqual([line])
        await expect(page.getByTestId(`form-table-lines-${line}-who-button`)).toHaveText(
            TEST_COLLABORATOR_NAME
        )
    })
}

async function removeMember(page: Page, email: string) {
    await openMembers(page)
    await (await findMember(page, email)).click()
    await page.getByTestId('member-remove').click()
    await page.getByTestId('member-remove-name').fill('new user')
    await page.getByTestId('member-remove-confirm').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('a person who was removed keeps the name, and is not offered', async ({ page, newMember }) => {
    const leaver = await newMember()
    await login(page)
    const form = await buildForm(page)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, 'form-input-reviewer', leaver.email)
    await choose(page, 'form-input-helpers', leaver.email)
    const row = await addCrew(page)
    await choose(page, crewCell(row), leaver.email)
    await createWidget(page)

    await removeMember(page, leaver.email)
    await navigateToPackage(page, 'formsstub')
    await openWidget(page, name)
    await expect(button(page, 'reviewer')).toHaveText('New User')
    await expect(chip(page, 'helpers', 'New User')).toBeVisible()
    await expect(page.getByTestId(`${crewCell(row)}-button`)).toHaveText('New User')

    // The write does not check the persons again, who did not change
    await saveWidget(page, uniqueRecord('Changed widget'))

    await button(page, 'reviewer').click()
    await search(page).fill(leaver.email)
    await expect(page.getByText('Nobody found', { exact: true })).toBeVisible()
})

test('a required person that is not there gets the error and the focus', async ({ page }) => {
    await login(page)
    const form = uniqueRecord('Required person')
    await openFormsSettings(page, WIDGET)
    await createForm(page, form)
    const [firstPage = ''] = await pageKeys(page)
    await addField(page, firstPage, 'user', 'Owner')
    await propControl(page, 'required').click()
    await addField(page, firstPage, 'user', 'Team')
    await propControl(page, 'multiple').click()
    await propControl(page, 'required').click()
    await saveForm(page)

    await startWidget(page, form, uniqueRecord('Widget'))
    await page.getByTestId('formsstub-widget-create').click()
    await expect(page.getByTestId('form-field-owner')).toContainText('Owner is required')
    await expect(button(page, 'owner')).toBeFocused()
    // A required value has no None
    await button(page, 'owner').click()
    await expect(search(page)).toBeFocused()
    await expect(page.getByRole('menuitem', { name: 'None' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await choose(page, 'form-input-owner', TEST_USER_EMAIL)
    await page.getByTestId('formsstub-widget-create').click()
    await expect(page.getByTestId('form-field-team')).toContainText('Team is required')
    await expect(button(page, 'team')).toBeFocused()
    await choose(page, 'form-input-team', TEST_USER_EMAIL)
    await createWidget(page)
})

test('a person is chosen and removed with the keyboard only', async ({ page }) => {
    await login(page)
    const form = await buildForm(page)
    await startWidget(page, form, uniqueRecord('Widget'))

    const reviewer = button(page, 'reviewer')
    await reviewer.focus()
    await page.keyboard.press('Enter')
    await expect(search(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(reviewer).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(search(page)).toBeFocused()
    await page.keyboard.type(TEST_COLLABORATOR_EMAIL)
    const rows = options(page, 'form-input-reviewer')
    await expect(rows).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await expect(rows).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(reviewer).toHaveText(TEST_COLLABORATOR_NAME)
    await expect(reviewer).toBeFocused()

    for (const email of [TEST_USER_EMAIL, TEST_COLLABORATOR_EMAIL])
        await choose(page, 'form-input-helpers', email)
    // The focus goes to the next chip, and after the last one to the button that adds
    await chip(page, 'helpers', TEST_USER_NAME).focus()
    await page.keyboard.press('Enter')
    await expect(chip(page, 'helpers', TEST_COLLABORATOR_NAME)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(button(page, 'helpers')).toBeFocused()
})

test('two persons change a person at once, and the note names the other one', async ({ page }) => {
    await login(page)
    const form = await buildForm(page)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    const row = await addCrew(page)
    await createWidget(page)

    const second = await signInAsCollaborator(page, { startAt: '/formsstub' })
    const other = second.page
    await openWidget(page, name)
    await openWidget(other, name)

    // The stored reviewer is the first person, by the default: each one makes a change of their own
    await button(page, 'reviewer').click()
    await page.getByRole('menuitem', { name: 'None' }).click()
    await choose(page, crewCell(row), TEST_USER_EMAIL)
    await choose(other, 'form-input-reviewer', TEST_COLLABORATOR_EMAIL)
    await choose(other, crewCell(row), TEST_COLLABORATOR_EMAIL)
    await saveWidget(other, name)

    const note = `Another person changed this to ${TEST_COLLABORATOR_NAME}`
    await expect(page.getByTestId('form-field-reviewer-note')).toContainText(note)
    await expect(page.getByTestId(`form-table-crew-note-${row}-who`)).toContainText(note)
    await second.close()
})

test('rules read an empty person and set the current user', async ({ page }) => {
    await login(page)
    const form = uniqueRecord('Person rules')
    await openFormsSettings(page, WIDGET)
    await createForm(page, form)
    const [firstPage = ''] = await pageKeys(page)
    await addField(page, firstPage, 'user', 'Assignee')
    await addField(page, firstPage, 'user', 'Backup')
    await addField(page, firstPage, 'text', 'Why')
    await propControl(page, 'hidden').click()

    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'assignee')
    await pick(page, 'form-cond-op-0-0', 'is_empty')
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'why')
    await pick(page, 'form-action-kind-0-0', 'show')

    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-1').click()
    await pick(page, 'form-cond-field-1-0', 'assignee')
    await pick(page, 'form-cond-op-1-0', 'not_empty')
    await page.getByTestId('form-action-add-1').click()
    await pick(page, 'form-action-target-1-0', 'backup')
    await pick(page, 'form-action-kind-1-0', 'set_value')
    await page.getByTestId('form-action-value-1-0-me').click()
    await saveForm(page)

    await startWidget(page, form, uniqueRecord('Widget'))
    await expect(page.getByTestId('form-field-why')).toBeVisible()
    await expect(button(page, 'backup')).toHaveText('Choose…')
    await choose(page, 'form-input-assignee', TEST_COLLABORATOR_EMAIL)
    await expect(page.getByTestId('form-field-why')).toHaveCount(0)
    await expect(button(page, 'backup')).toHaveText(TEST_USER_NAME)
})

/** The kinds that a menu of the builder offers, after a kind that each host has. */
async function expectNoPerson(anchor: Locator, person: Locator) {
    await expect(anchor).toBeVisible()
    await expect(person).toHaveCount(0)
}

test('the builder of a web form offers no person, as a field or as a column', async ({ page }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, uniqueRecord('No persons'))
    const [firstPage = ''] = await pageKeys(page)

    await page.getByTestId(`form-add-field-${firstPage}`).click()
    await expectNoPerson(page.getByTestId('form-kind-table'), page.getByTestId('form-kind-user'))
    await page.keyboard.press('Escape')

    await addField(page, firstPage, 'table', 'Lines')
    await properties(page).getByTestId('form-column-add').click()
    await expectNoPerson(
        page.getByTestId('form-column-kind-text'),
        page.getByTestId('form-column-kind-user')
    )
})
