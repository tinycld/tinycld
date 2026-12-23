// The circle of the signed-in user in the shell. The seed makes one user with a picture, one with a picture that has no
// thumbnail, and one with an emoji: no screen uploads a picture yet. The rules of the fields are in
// packages/core/server/schema.test.ts.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openUserMenu,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'

test.use({ seedEnv: 'test-avatar' })

const THUMB = /\/api\/files\/\w+\/thumb\/256x256\?/

const inRail = (page: Page) =>
    page.getByRole('button', { name: 'User menu', exact: true }).getByTestId('current-user-avatar')
const inDrawer = (page: Page) => page.getByTestId('more-drawer').getByTestId('current-user-avatar')

const loginAsCollaborator = (page: Page) =>
    loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)

/** The picture is loaded, and the seeded crop shows its top right quarter: twice the size, moved to the left. */
async function expectCroppedPicture(avatar: Locator, size: number): Promise<void> {
    const box = avatar.getByTestId('current-user-avatar-image')
    const image = box.locator('img')
    await expect(image).toHaveAttribute('src', THUMB)
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
    await expect(box).toHaveCSS('width', `${2 * size}px`)
    await expect(box).toHaveCSS('height', `${2 * size}px`)
    await expect(box).toHaveCSS('left', `-${size}px`)
    await expect(box).toHaveCSS('top', '0px')
}

const backgroundOf = (avatar: Locator) =>
    avatar.evaluate(element => getComputedStyle(element).backgroundColor)

const tokenColor = (page: Page, name: string) =>
    page.evaluate(token => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = `var(--color-avatar-${token})`
        document.body.append(probe)
        const { backgroundColor } = getComputedStyle(probe)
        probe.remove()
        return backgroundColor
    }, name)

/** The chosen color is only in the row of the user. While the row does not load, the color comes from the id. */
async function expectLetters(avatar: Locator, text: string, color: string): Promise<void> {
    await expect(avatar).toHaveText(text)
    const expected = await tokenColor(avatar.page(), color)
    expect(expected).toMatch(/^rgb\(/)
    await expect.poll(() => backgroundOf(avatar)).toBe(expected)
}

/** Counts the requests for a thumbnail. Those that `fails` names get no answer. */
async function watchThumbnails(page: Page, fails: (request: number) => boolean = () => false) {
    const seen = { count: 0 }
    await page.route(THUMB, route => {
        seen.count += 1
        return fails(seen.count) ? route.abort() : route.continue()
    })
    return seen
}

test('the picture shows with its crop, in the rail and in the More drawer', async ({ page }) => {
    await login(page)
    await expectCroppedPicture(inRail(page), 32)
    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await expectCroppedPicture(inDrawer(page), 36)
})

test('a picture with no thumbnail gives the initials in the chosen color', async ({ page }) => {
    const thumbnails = await watchThumbnails(page)
    await loginAsCollaborator(page)
    await expectLetters(inRail(page), 'CT', 'teal')
    // One more try with a new address, and then no other: each new address would fail again
    await expect.poll(() => thumbnails.count).toBe(2)
    // Again: the initials also show while the first address loads
    await expectLetters(inRail(page), 'CT', 'teal')
    await openUserMenu(page)
    await expect(page.getByText('Sign out', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    expect(thumbnails.count).toBe(2)

    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await expectLetters(inDrawer(page), 'CT', 'teal')
})

test('a picture that fails one time loads from a new address', async ({ page }) => {
    const thumbnails = await watchThumbnails(page, request => request === 1)
    await login(page)
    await expectCroppedPicture(inRail(page), 32)
    expect(thumbnails.count).toBe(2)
})

test('a user with no picture shows the emoji', async ({ page }) => {
    await loginAs(page, 'admin@tinycld.org', 'AdminPass1234!')
    await expectLetters(inRail(page), '🦖', 'yellow')
})
