// The groups of the settings. The parts of a share dialog have no screen in core: `use-group-grants.test.ts` has their data.
import type { Locator, Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { disableUser } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites, watchSaves } from './held-writes'
import {
    findMember,
    login,
    loginAs,
    openMembers,
    openSettings,
    openSettingsItem,
    PHONE,
    settingsLink,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
} from './helpers'

const row = (page: Page, name: string) => page.getByTestId(`group-row-${name}`)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const person = (page: Page, email: string) => page.getByTestId(`group-candidate-${email}`)
const member = (page: Page, email: string) => page.getByTestId(`group-member-${email}`)
const search = (page: Page) => field(page, 'Add a person')

async function openGroups(page: Page) {
    await openSettingsItem(page, 'Groups')
    await expect(button(page, 'New group')).toBeVisible()
}

/** Ends with the drawer of the new group on the screen. */
async function makeGroup(page: Page, name: string, description = '') {
    await button(page, 'New group').click()
    await field(page, 'Name').fill(name)
    await field(page, 'Description').fill(description)
    await button(page, 'Save').click()
    await expect(dialog(page, name)).toBeVisible()
    await expect(dialog(page, 'New group')).toHaveCount(0)
}

async function addPerson(page: Page, email: string) {
    await search(page).fill(email)
    await person(page, email).getByRole('button').click()
    await expect(member(page, email)).toBeVisible()
    // The name is beside the avatar, and a screen reader must say it one time
    await expect(member(page, email).getByRole('img', { name: /./ })).toHaveCount(0)
}

async function deleteOpenGroup(page: Page, name: string) {
    await button(page, 'Delete group').click()
    await dialog(page, 'Delete group').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(row(page, name)).toHaveCount(0)
}

/**
 * True when nothing covers the middle of the element. An open sheet makes the rest of the page inert, and a click goes
 * through an inert drawer that covers the sheet. So this lifts `inert` for the test, before the next frame.
 */
const isPaintedOnTop = (target: Locator) =>
    target.evaluate(element => {
        const inert = [...document.querySelectorAll('[inert]')]
        for (const node of inert) node.removeAttribute('inert')
        const { left, top, width, height } = element.getBoundingClientRect()
        const hit = document.elementFromPoint(left + width / 2, top + height / 2)
        for (const node of inert) node.setAttribute('inert', '')
        return element.contains(hit)
    })

test('an owner makes a group, puts a person in it, changes it and deletes it', async ({ page }) => {
    await login(page)
    await openGroups(page)

    await button(page, 'New group').click()
    await expect(field(page, 'Name')).toBeFocused()
    await button(page, 'Save').click()
    await expect(page.getByText('Name is required', { exact: true })).toBeVisible()
    await field(page, 'Name').fill('Crew')
    await field(page, 'Description').fill('Field team')
    await field(page, 'Name').press('Enter')
    const crew = dialog(page, 'Crew')
    await expect(crew).toContainText('Field team')
    await expect(crew).toContainText('No members yet')
    await expect(search(page)).toBeFocused()

    await search(page).fill('collab')
    await button(page, `Add ${TEST_COLLABORATOR_NAME}`).click()
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toContainText(TEST_COLLABORATOR_NAME)
    await expect(search(page)).toHaveValue('')
    await expect(search(page)).toBeFocused()
    // Who is in the group is not offered again
    await search(page).fill('collab')
    await expect(page.getByText('No person found', { exact: true })).toBeVisible()
    await crew.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(crew).toHaveCount(0)
    await expect(row(page, 'Crew')).toContainText('1 member')
    await expect(row(page, 'Crew')).toContainText('Field team')

    // A second group cannot have the name
    await button(page, 'New group').click()
    await field(page, 'Name').fill('Crew')
    await button(page, 'Save').click()
    const form = dialog(page, 'New group')
    await expect(form.getByText('Another group has this name', { exact: true })).toBeVisible()
    await field(page, 'Name').press('Escape')
    await expect(form).toHaveCount(0)
    await expect(button(page, 'New group')).toBeFocused()

    await row(page, 'Crew').press('Enter')
    await button(page, 'Edit group').press('Enter')
    await expect(field(page, 'Name')).toHaveValue('Crew')
    await expect(field(page, 'Description')).toHaveValue('Field team')
    await field(page, 'Name').fill('Ground crew')
    await field(page, 'Description').fill('Night team')
    await field(page, 'Name').press('Enter')
    const renamed = dialog(page, 'Ground crew')
    await expect(renamed).toContainText('Night team')
    await expect(button(page, 'Edit group')).toBeFocused()

    await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).press('Enter')
    const removal = dialog(page, 'Remove from the group')
    // Two persons can have the same name
    await expect(removal).toContainText(`${TEST_COLLABORATOR_NAME} (${TEST_COLLABORATOR_EMAIL})`)
    await removal.getByRole('button', { name: 'Cancel', exact: true }).press('Enter')
    await expect(button(page, `Remove ${TEST_COLLABORATOR_NAME}`)).toBeFocused()
    await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).press('Enter')
    await removal.getByRole('button', { name: 'Remove', exact: true }).press('Enter')
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toHaveCount(0)
    await expect(renamed).toContainText('No members yet')
    await expect(search(page)).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(renamed).toHaveCount(0)
    await expect(row(page, 'Ground crew')).toBeFocused()
    await expect(row(page, 'Ground crew')).toContainText('0 members')
    await expect(row(page, 'Ground crew')).toContainText('Night team')

    await row(page, 'Ground crew').press('Enter')
    await button(page, 'Delete group').press('Enter')
    const deletion = dialog(page, 'Delete group')
    await expect(deletion).toContainText('shared with the group')
    await deletion.getByRole('button', { name: 'Cancel', exact: true }).press('Enter')
    await expect(button(page, 'Delete group')).toBeFocused()
    await button(page, 'Delete group').press('Enter')
    await deletion.getByRole('button', { name: 'Delete', exact: true }).press('Enter')
    await expect(row(page, 'Ground crew')).toHaveCount(0)
    await expect(renamed).toHaveCount(0)
    await expect(button(page, 'New group')).toBeFocused()
})

test('the search offers no guest and no disabled user', async ({ page, server, newMember }) => {
    const active = await newMember()
    const guest = await newMember('guest')
    const disabled = await newMember()
    await disableUser(server, disabled.id)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Choice')
    // This proves that the list is there. Not with the name: other specs make more persons with it than the 20 of the list
    await search(page).fill(active.email)
    await expect(person(page, active.email)).toBeVisible()
    for (const { email } of [guest, disabled]) {
        await search(page).fill(email)
        await expect(page.getByText('No person found', { exact: true })).toBeVisible()
    }
    // A member who is disabled later stays, so that a manager can see and remove the row
    await addPerson(page, active.email)
    await disableUser(server, active.id)
    await expect(member(page, active.email)).toContainText('Disabled')
    await deleteOpenGroup(page, 'Choice')
})

test('a group that another manager deletes closes its drawer', async ({
    page,
    browser,
    newMember,
}) => {
    await login(page)
    await openGroups(page)
    const { email, password } = await newMember('admin')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await openGroups(other)

    await makeGroup(page, 'Short')
    await expect(row(other, 'Short')).toBeVisible()
    await row(other, 'Short').click()
    await addPerson(other, TEST_COLLABORATOR_EMAIL)
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toBeVisible()
    await deleteOpenGroup(other, 'Short')
    await expect(dialog(page, 'Short')).toHaveCount(0)
    await expect(button(page, 'New group')).toBeFocused()
    await context.close()
})

test('a text that a manager types during a save stays, and the dialog too', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Slow')
    await button(page, 'Edit group').click()
    await field(page, 'Name').fill('Slow crew')
    writes.start()
    await button(page, 'Save').click()
    await writes.arrived()
    await field(page, 'Description').fill('Late team')
    writes.stop()
    await writes.accept()
    await expect(button(page, 'Save')).toBeEnabled()
    await expect(field(page, 'Description')).toHaveValue('Late team')
    await button(page, 'Save').click()
    await expect(dialog(page, 'Edit group')).toHaveCount(0)
    await expect(dialog(page, 'Slow crew')).toContainText('Late team')
    await deleteOpenGroup(page, 'Slow crew')
})

test('of two managers who change a group, each keeps the text of the other', async ({
    page,
    browser,
    newMember,
}) => {
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Pair', 'Day team')
    const { email, password } = await newMember('admin')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await openGroups(other)
    await row(other, 'Pair').click()

    await button(page, 'Edit group').click()
    await field(page, 'Name').fill('Pair of two')
    await button(other, 'Edit group').click()
    await field(other, 'Description').fill('Night team')
    await button(other, 'Save').click()
    // The open dialog follows where this manager typed nothing
    await expect(field(page, 'Description')).toHaveValue('Night team')
    await expect(field(page, 'Name')).toHaveValue('Pair of two')

    await button(other, 'Edit group').click()
    await field(other, 'Name').fill('Couple')
    await button(other, 'Save').click()
    await expect(page.getByText('Another person changed this to Couple')).toBeVisible()
    await expect(field(page, 'Name')).toHaveValue('Pair of two')
    await button(page, 'Save').click()
    await expect(dialog(page, 'Edit group')).toHaveCount(0)
    await expect(dialog(other, 'Pair of two')).toContainText('Night team')
    await deleteOpenGroup(page, 'Pair of two')
    await context.close()
})

test('a save on its way keeps its dialog open, and a refusal shows there', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    writes.start()
    await button(page, 'New group').click()
    await field(page, 'Name').fill('Refused')
    await button(page, 'Save').click()
    await expect(button(page, 'Cancel')).toBeDisabled()
    await field(page, 'Name').press('Escape')
    await button(page, 'Close').click()
    await page.mouse.click(5, 5)
    await expect(field(page, 'Name')).toHaveValue('Refused')
    await writes.refuse('rule_denied')
    const form = dialog(page, 'New group')
    await expect(form.getByText('You cannot make a group.', { exact: true })).toBeVisible()
    await expect(field(page, 'Name')).toHaveValue('Refused')
    await field(page, 'Name').press('Escape')
    await expect(form).toHaveCount(0)
    await expect(row(page, 'Refused')).toHaveCount(0)
})

// The open dialog keeps the links of the page out of reach, so a user leaves with the Back button
test('a save that is refused after the user left the screen gives a message there', async ({
    page,
}) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    writes.start()
    await button(page, 'New group').click()
    await field(page, 'Name').fill('Lost')
    await button(page, 'Save').click()
    await expect(button(page, 'Cancel')).toBeDisabled()
    await page.goBack()
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await writes.refuse({ code: 'conflict', field: 'name' })
    const toast = page.getByTestId('toast-card')
    await expect(toast).toContainText('Something went wrong in the form you left')
    await expect(toast).toContainText('Name: Another group has this name')
})

const isOfMembers = (request: Record<string, unknown>) => request.collection === 'group_members'

test('a group with too many members tells it, and offers no search', async ({ page }) => {
    const saves = watchSaves(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Everybody')
    await addPerson(page, TEST_COLLABORATOR_EMAIL)
    // The member shows before the server has it
    await expect.poll(() => saves.join()).toContain('"collection":"group_members"')

    const withMany = (groups: unknown) =>
        (groups as { key: string[] }[]).map(({ key }) => ({ key, values: { members: 10_001 } }))
    await changeAnswers(page, {
        refuse: request =>
            isOfMembers(request) && request.t !== 'agg' ? 'too_many_rows' : undefined,
        change: answer => {
            if (answer.t === 'aggSnapshot') return { ...answer, groups: withMany(answer.groups) }
            if (answer.t === 'aggChange') return { ...answer, upserts: withMany(answer.upserts) }
            return answer
        },
    })
    // The socket of the page is open, and only a new one goes through the change
    await page.reload()
    await expect(row(page, 'Everybody')).toContainText('10001 members')
    await row(page, 'Everybody').click()
    await expect(dialog(page, 'Everybody')).toContainText(
        'This group has more than 10,000 members. That is too many to show or change them here.'
    )
    await expect(search(page)).toHaveCount(0)
    await deleteOpenGroup(page, 'Everybody')
})

test('the list tells why the groups have no number of members', async ({ page }) => {
    await changeAnswers(page, {
        refuse: request =>
            isOfMembers(request) && request.t === 'agg' ? 'too_many_groups' : undefined,
    })
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Uncounted')
    await expect(page.getByTestId('group-counts-failure')).toHaveText(
        'The numbers of members did not load. This occurs when more than 1,000 groups have members.'
    )
    await deleteOpenGroup(page, 'Uncounted')
})

test('the groups and the members that did not load come after another try', async ({ page }) => {
    const saves = watchSaves(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Again')
    await addPerson(page, TEST_COLLABORATOR_EMAIL)
    // The member shows before the server has it
    await expect.poll(() => saves.join()).toContain('"collection":"group_members"')
    const tryAgain = (testID: string) =>
        page.getByTestId(testID).getByRole('button', { name: 'Try again' })

    // Empty for none: a request that is no subscription has no collection
    let refused = 'user_groups'
    await changeAnswers(page, {
        refuse: request =>
            request.collection === refused && request.t !== 'agg' ? 'too_many_rows' : undefined,
    })
    // The socket of the page is open, and only a new one goes through the change
    await page.reload()
    await expect(page.getByTestId('groups-failure')).toContainText('The groups did not load.')
    refused = 'group_members'
    await tryAgain('groups-failure').click()

    await row(page, 'Again').click()
    await expect(page.getByTestId('group-members-failure')).toContainText(
        'The members did not load.'
    )
    refused = ''
    await tryAgain('group-members-failure').click()
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toBeVisible()
    await deleteOpenGroup(page, 'Again')
})

test('a refused change of a member gives the row back, with a message', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Kept')
    await addPerson(page, TEST_COLLABORATOR_EMAIL)
    const toast = page.getByTestId('toast-card')
    writes.start()

    await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).press('Enter')
    await button(page, 'Remove').press('Enter')
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toHaveCount(0)
    // Another dialog, before the answer
    await page.keyboard.press('Escape')
    await button(page, 'Edit group').press('Enter')
    await writes.refuse('rule_denied')
    await expect(toast.getByText('You cannot change the members of a group.')).toBeVisible()
    await expect(member(page, TEST_COLLABORATOR_EMAIL)).toBeAttached()
    await expect(field(page, 'Name')).toHaveValue('Kept')
    await page.keyboard.press('Escape')

    await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).press('Enter')
    await button(page, 'Remove').press('Enter')
    await writes.refuse('rule_denied')
    await expect(button(page, `Remove ${TEST_COLLABORATOR_NAME}`)).toBeFocused()

    // Another page removed the member already
    await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).press('Enter')
    await button(page, 'Remove').press('Enter')
    await writes.refuse('not_found')
    await expect(dialog(page, 'Remove from the group')).toHaveCount(0)
})

/** The server deletes a large group in more than one call. No test here makes one: `org-group-delete.test.ts` does. */
const DELETE_CALL = { call: 'core.deleteGroup' }

const UNFINISHED =
    'did not finish. The group can have fewer members now. Choose Delete again to go on.'

test('a delete shows its work until the last call, and a failure shows in its dialog', async ({
    page,
}) => {
    const calls = await holdWrites(page, DELETE_CALL)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Many')
    calls.start()
    const deletion = dialog(page, 'Delete group')
    const confirm = deletion.getByRole('button', { name: 'Delete', exact: true })
    const busy = deletion.getByRole('button', { name: 'Deleting…', exact: true })
    await button(page, 'Delete group').press('Enter')

    await confirm.press('Enter')
    await expect(busy).toBeDisabled()
    await expect(button(page, 'Cancel')).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.mouse.click(5, 5)
    await calls.refuse('conflict')
    await expect(deletion).toContainText(
        'This group is in use. Remove it from the places that need it, then try again.'
    )
    await expect(confirm).toBeFocused()

    await confirm.press('Enter')
    await calls.refuse('rule_denied')
    await expect(deletion).toContainText('You cannot delete this group.')

    // The first call did a part, and the second one stopped
    await confirm.press('Enter')
    await calls.answer({ isDone: false })
    await calls.refuse('hook_timeout')
    await expect(deletion).toContainText(`The delete of “Many” ${UNFINISHED}`)
    await button(page, 'Cancel').press('Enter')
    await expect(deletion).toHaveCount(0)
    await expect(button(page, 'Delete group')).toBeFocused()
    await expect(row(page, 'Many')).toBeAttached()

    await button(page, 'Delete group').press('Enter')
    await expect(deletion).not.toContainText(UNFINISHED)
    await confirm.press('Enter')
    await calls.answer({ isDone: false })
    await expect(busy).toBeDisabled()
    await calls.accept()
    await expect(row(page, 'Many')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, 'New group')).toBeFocused()
})

test('a delete that fails after the user left the screen gives a message', async ({ page }) => {
    const calls = await holdWrites(page, DELETE_CALL)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Left')
    calls.start()
    await button(page, 'Delete group').click()
    await button(page, 'Delete').click()
    await calls.arrived()
    await page.goBack()
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await calls.refuse('hook_timeout')
    await expect(page.getByTestId('toast-card')).toContainText(`The delete of “Left” ${UNFINISHED}`)
})

for (const role of ['member', 'guest'] as const) {
    test(`a ${role} gets a sentence at the address, and no link`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        await loginAs(page, email, password, { startAt: '/a/settings/groups' })
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(button(page, 'New group')).toHaveCount(0)
        await openSettings(page)
        await expect(settingsLink(page, 'Labels')).toBeVisible()
        await expect(settingsLink(page, 'Groups')).toHaveCount(0)
    })
}

const groupRows = (page: Page) => page.getByTestId(/^group-row-/)

for (const { lost, isStored } of [
    { lost: 'answer', isStored: true },
    { lost: 'save', isStored: false },
]) {
    test(`a second save after a lost ${lost} makes one group, with the newest text`, async ({
        page,
    }) => {
        const writes = await holdWrites(page)
        await login(page)
        await openGroups(page)
        const name = `Lost ${lost}`
        await button(page, 'New group').click()
        await field(page, 'Name').fill(name)
        await field(page, 'Description').fill('First text')
        writes.start()
        await button(page, 'Save').click()
        if (isStored) await writes.loseAnswer()
        else await writes.loseWrite()
        const form = dialog(page, 'New group')
        await expect(form).toContainText('Your change may be saved: look before you try again.')
        writes.stop()

        // The same name: it is the one of this group, and not of another one
        await field(page, 'Description').fill('Newest text')
        await button(page, 'Save').click()
        const drawer = dialog(page, name)
        await expect(drawer).toContainText('Newest text')
        await page.keyboard.press('Escape')
        await expect(groupRows(page).filter({ hasText: name })).toHaveCount(1)

        // The next group is another one
        await makeGroup(page, `${name}, the next`)
        await page.keyboard.press('Escape')
        await expect(groupRows(page).filter({ hasText: name })).toHaveCount(2)
    })
}

test('a user who puts the old name back after a lost answer gets the old name', async ({
    page,
}) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'First name')
    await button(page, 'Edit group').click()
    const form = dialog(page, 'Edit group')
    await field(page, 'Name').fill('Second name')
    writes.start()
    await button(page, 'Save').click()
    await writes.loseAnswer()
    await expect(form).toContainText('Your change may be saved: look before you try again.')
    writes.stop()

    await field(page, 'Name').fill('First name')
    await button(page, 'Save').click()
    await expect(form).toHaveCount(0)
    await page.keyboard.press('Escape')
    // What the server has, and not what this page believes
    await page.reload()
    await expect(row(page, 'First name')).toBeVisible()
    await expect(row(page, 'Second name')).toHaveCount(0)
})

test('a second press after a lost answer puts a person in the group one time', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Lost person')
    for (const isStored of [false, true]) {
        await search(page).fill(TEST_COLLABORATOR_EMAIL)
        writes.start()
        await person(page, TEST_COLLABORATOR_EMAIL).getByRole('button').click()
        if (isStored) await writes.loseAnswer()
        else await writes.loseWrite()
        await expect(page.getByTestId('toast-card').last()).toContainText('may be saved')
        writes.stop()
        // The list says what the server has, so a person who is in the group is not offered again
        await expect(member(page, TEST_COLLABORATOR_EMAIL)).toHaveCount(isStored ? 1 : 0)
    }
    await search(page).fill(TEST_COLLABORATOR_EMAIL)
    await expect(page.getByText('No person found', { exact: true })).toBeVisible()
})

test('a save of a group sends only what the user changed', async ({ page, newMember, browser }) => {
    await login(page)
    await openGroups(page)
    await makeGroup(page, 'Two managers', 'Old text')
    await button(page, 'Edit group').click()
    await field(page, 'Name').fill('Two managers, new name')

    const other = await newMember('admin')
    const context = await browser.newContext()
    const otherPage = await context.newPage()
    await loginAs(otherPage, other.email, other.password)
    await openGroups(otherPage)
    await row(otherPage, 'Two managers').click()
    await button(otherPage, 'Edit group').click()
    await field(otherPage, 'Description').fill('Text of the other manager')
    await button(otherPage, 'Save').click()
    await expect(dialog(otherPage, 'Two managers')).toContainText('Text of the other manager')
    await context.close()

    await button(page, 'Save').click()
    await expect(dialog(page, 'Two managers, new name')).toContainText('Text of the other manager')
})

/** The id of the group that the page saved. No screen shows it. */
function groupIdOf(saves: string[]): string | undefined {
    const operations: { collection: string; row?: { id: string } }[] = saves.flatMap(save =>
        JSON.parse(save)
    )
    return operations.find(({ collection }) => collection === 'user_groups')?.row?.id
}

// The parts are those of `filestub`
test('a package shows its parts in the drawers and in the questions about a removal', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    const { id: userId, email } = await newMember()
    await login(page)

    await openMembers(page)
    await (await findMember(page, email)).click()
    const personPart = page.getByTestId('filestub-member-part')
    await expect(personPart).toContainText('Widgets of this person')
    await expect(personPart).toContainText(`Person ${userId}`)
    await page.keyboard.press('Escape')
    await expect(personPart).toHaveCount(0)

    await openGroups(page)
    await makeGroup(page, 'Parts')
    await expect.poll(() => groupIdOf(saves)).toBeDefined()
    const groupId = groupIdOf(saves)
    const groupPart = page.getByTestId('filestub-group-part')
    await expect(groupPart).toContainText('Widgets of this group')
    await expect(groupPart).toContainText(`Group ${groupId}`)
    await addPerson(page, email)

    const lost = page.getByTestId('filestub-removal-part')
    await member(page, email).getByRole('button').click()
    await expect(lost).toContainText('Widgets that are lost')
    await expect(lost).toContainText(`Group ${groupId}, person ${userId}`)
    await dialog(page, 'Remove from the group')
        .getByRole('button', { name: 'Cancel', exact: true })
        .click()
    await expect(lost).toHaveCount(0)

    await button(page, 'Delete group').click()
    await expect(lost).toContainText(`Group ${groupId}, all members`)
    await dialog(page, 'Delete group').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(row(page, 'Parts')).toHaveCount(0)
})

// The dialogs are sheets there, above the drawer
test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('an admin makes a group, adds and removes a person, and deletes it', async ({
        page,
        newMember,
    }) => {
        const { email, password } = await newMember('admin')
        await loginAs(page, email, password)
        await openGroups(page)
        await makeGroup(page, 'Trip', 'By train')
        await addPerson(page, TEST_COLLABORATOR_EMAIL)
        await button(page, 'Edit group').click()
        await field(page, 'Name').fill('Journey')
        await button(page, 'Save').click()
        await expect(dialog(page, 'Journey')).toBeVisible()

        await button(page, `Remove ${TEST_COLLABORATOR_NAME}`).click()
        await expect.poll(() => isPaintedOnTop(button(page, 'Remove'))).toBe(true)
        await button(page, 'Remove').click()
        await expect(member(page, TEST_COLLABORATOR_EMAIL)).toHaveCount(0)
        await deleteOpenGroup(page, 'Journey')
        await expect(button(page, 'New group')).toBeFocused()
    })

    // The focus in the search opens the keyboard, which covers the members
    test('the focus stays in the drawer and out of the search after an add and a removal', async ({
        page,
        newMember,
    }) => {
        const other = await newMember()
        await login(page)
        await openGroups(page)
        await makeGroup(page, 'Quiet')
        const close = dialog(page, 'Quiet').getByRole('button', { name: 'Close', exact: true })
        const removeOf = (email: string) => member(page, email).getByRole('button')
        for (const email of [TEST_COLLABORATOR_EMAIL, other.email]) {
            await addPerson(page, email)
            await expect(close).toBeFocused()
        }

        // The list is in the order of the names, so the collaborator comes before "New User"
        for (const [email, next] of [
            [TEST_COLLABORATOR_EMAIL, removeOf(other.email)],
            [other.email, close],
        ] as const) {
            await removeOf(email).click()
            await button(page, 'Remove').click()
            await expect(member(page, email)).toHaveCount(0)
            await expect(next).toBeFocused()
        }
        await deleteOpenGroup(page, 'Quiet')
    })
})
