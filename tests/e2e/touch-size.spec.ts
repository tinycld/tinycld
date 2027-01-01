// The size of the buttons depends on the pointer and not on the width: a phone on its side and a tablet have the wide
// layout and a finger, and a narrow window on a desk has a mouse.
import type { Locator, Page } from '@playwright/test'
import type { NewMember } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    expectTouchSize,
    findMember,
    layoutSizeOf,
    login,
    loginAs,
    navigateToPackage,
    newInvitedUser,
    openAccountSecurity,
    openMembers,
    openSettingsItem,
    openUserMenu,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
} from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })

const heightOf = async (target: Locator) => (await layoutSizeOf(target)).height

/** Opens each screen, and gives `check` the buttons of it. */
async function visitButtons(page: Page, check: (target: Locator) => Promise<void>) {
    await login(page)
    await openSettingsItem(page, 'Profile')
    for (const testID of ['avatar-upload', 'avatar-choose-emoji', 'profile-change-email']) {
        await check(page.getByTestId(testID))
    }
    await page.getByTestId('profile-change-email').click()
    await check(dialog(page, 'Change email').getByRole('button', { name: 'Cancel', exact: true }))
    await page.keyboard.press('Escape')

    // The panels of the second factor are in `security-mfa.spec.ts`: this user must keep a sign-in with a password only
    await openAccountSecurity(page)
    for (const testID of [
        'change-password',
        'totp-start',
        'sign-out-everywhere',
        'app-password-create',
    ]) {
        await check(page.getByTestId(testID))
    }
    await page.getByTestId('app-password-create').click()
    await page.getByPlaceholder('Thunderbird on my laptop').fill('Sizes')
    await check(page.getByTestId('app-password-send'))
    await page.getByTestId('app-password-send').click()
    await check(page.getByTestId('app-password-copy'))
    await check(page.getByTestId('app-password-done'))
    await page.getByTestId('app-password-done').click()
    await check(button(page, 'Revoke Sizes'))
    await button(page, 'Revoke Sizes').click()
    await check(page.getByTestId('app-password-revoke'))
    await page.getByTestId('app-password-revoke').click()
    await expect(button(page, 'Revoke Sizes')).toHaveCount(0)

    // Screens that give their buttons no size of their own: the button of core has it
    await openSettingsItem(page, 'Branding')
    await check(page.getByTestId('org-name-save'))
    await check(page.getByTestId('brand-color-save'))
    await openSettingsItem(page, 'Storage')
    await check(button(page, 'Save Limit'))

    await openSettingsItem(page, 'Account access')
    await check(page.getByTestId('account-delete'))

    await openSettingsItem(page, 'Labels')
    await check(button(page, 'New label'))

    await openSettingsItem(page, 'Groups')
    await check(button(page, 'New group'))
    await button(page, 'New group').click()
    await check(button(page, 'Cancel'))
    await check(button(page, 'Save'))
    const name = `Sizes ${page.viewportSize()?.width}`
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
    await button(page, 'Save').click()
    await expect(dialog(page, name)).toBeVisible()
    await page.getByRole('textbox', { name: 'Add a person' }).fill(TEST_COLLABORATOR_EMAIL)
    await check(button(page, `Add ${TEST_COLLABORATOR_NAME}`))
    await button(page, `Add ${TEST_COLLABORATOR_NAME}`).click()
    await check(button(page, `Remove ${TEST_COLLABORATOR_NAME}`))
    await check(button(page, 'Edit group'))
    await check(button(page, 'Delete group'))
    await button(page, 'Delete group').click()
    await dialog(page, 'Delete group').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(dialog(page, name)).toHaveCount(0)

    await openMembers(page)
    await check(button(page, 'Invite'))
    await button(page, 'Invite').click()
    const { name: person, email } = newInvitedUser('Sizes')
    await page.getByTestId('invite-name').fill(person)
    await page.getByTestId('invite-email').fill(email)
    await check(button(page, 'Cancel'))
    await check(page.getByTestId('invite-send'))
    await page.getByTestId('invite-send').click()
    for (const label of ['Copy link', 'Make a new link', 'Email a new link', 'Withdraw invite']) {
        await check(button(page, label))
    }
    await check(button(page, 'Done'))
    await button(page, 'Done').click()

    await (await findMember(page, TEST_COLLABORATOR_EMAIL)).click()
    for (const testID of [
        'member-make-reset',
        'member-send-reset',
        'member-sign-out',
        'member-disable',
        'member-remove',
    ]) {
        await check(page.getByTestId(testID))
    }
}

const isSmall = async (target: Locator) =>
    expect.soft(await heightOf(target), String(target)).toBeLessThan(44)

for (const viewport of [
    { width: PHONE.height, height: PHONE.width },
    { width: 1024, height: 768 },
]) {
    test.describe(`with a finger at ${viewport.width}x${viewport.height}`, () => {
        test.use({ viewport, hasTouch: true })
        test('each button is 44 px high', ({ page }) => visitButtons(page, expectTouchSize))
    })
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test.describe(`with a mouse at ${viewport.width}x${viewport.height}`, () => {
        test.use({ viewport })
        test('no button is 44 px high', ({ page }) => visitButtons(page, isSmall))
    })
}

async function openStubSidebar(page: Page) {
    await login(page)
    await navigateToPackage(page, 'automationstub')
    return button(page, 'Gizmo labels')
}

/** A control of one icon only needs the size in both directions. */
async function expectTouchSquare(target: Locator) {
    await expectTouchSize(target)
    expect.soft((await layoutSizeOf(target)).width, String(target)).toBeGreaterThanOrEqual(44)
}

test.describe('the frame with a finger', () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true })
    test('an item of a sidebar and the menu of the user take a finger', async ({ page }) => {
        await expectTouchSize(await openStubSidebar(page))
        await expectTouchSquare(button(page, 'User menu'))
    })
})

test.describe('the menu of a phone with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true })
    test('its close button takes a finger', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await expectTouchSquare(button(page, 'Close menu'))
    })
})

test('an item of a sidebar and the menu of the user stay small with a mouse', async ({ page }) => {
    await isSmall(await openStubSidebar(page))
    await isSmall(button(page, 'User menu'))
})

test.describe('the menu of a phone with a mouse', () => {
    test.use({ viewport: PHONE })
    test('its close button stays small', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await isSmall(button(page, 'Close menu'))
    })
})

// The track of a switch stays 28 px high. A finger can also press 4 px above it and 12 px below it. More above it would lie
// over a switch of the row before.
async function openSwitch(page: Page, { email, password }: NewMember) {
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Notifications')
    const target = page.getByTestId('notification-type-comment_mention')
    await expect(target).toBeEnabled()
    const box = await target.boundingBox()
    if (box === null) throw new Error('the switch is not on the screen')
    const x = box.x + box.width / 2
    const [top, bottom] = [box.y, box.y + box.height]
    /** Whether a press at this height is one on the switch. */
    const isPart = (y: number) =>
        target.evaluate(
            (element, point) => element.contains(document.elementFromPoint(point.x, point.y)),
            { x, y }
        )
    return { target, x, top, bottom, isPart }
}

test.describe('a switch with a finger', () => {
    test.use({ hasTouch: true })
    test('takes a tap in 44 px, with 4 of them above its track', async ({ page, newMember }) => {
        const { target, x, top, bottom, isPart } = await openSwitch(page, await newMember())
        await expect(target).toBeChecked()
        await page.touchscreen.tap(x, top - 3)
        await expect(target).not.toBeChecked()
        await page.touchscreen.tap(x, bottom + 11)
        await expect(target).toBeChecked()
        expect([await isPart(top - 5), await isPart(bottom + 13)]).toEqual([false, false])
    })
})

test('a switch with a mouse has no area outside its track', async ({ page, newMember }) => {
    const { top, bottom, isPart } = await openSwitch(page, await newMember())
    expect([await isPart(top - 3), await isPart(bottom + 3)]).toEqual([false, false])
})
