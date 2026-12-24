// The circle of the signed-in user in the shell, and the screen that changes it. For the shell, the seed makes one user
// with a picture, one with a picture that has no thumbnail, and one with an emoji. Each test of the screen makes a user
// of its own. The rules of the fields are in packages/core/server/schema.test.ts.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import {
    layoutSizeOf,
    login,
    loginAs,
    openSettingsItem,
    openUserMenu,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'
import {
    BAND_COLORS,
    colorsOf,
    countKeptPictures,
    drawPicture,
    expectColors,
    type PictureFile,
    POINTS,
    pickFile,
    turnedByCamera,
} from './pictures'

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

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const uploadButton = (page: Page) => button(page, 'Upload photo')
const preview = (page: Page) => page.getByTestId('avatar-preview')
const storedPicture = (page: Page) => page.getByTestId('avatar-preview-image').locator('img')
const cropper = (page: Page) => page.getByRole('dialog', { name: 'Frame your photo' })
const frame = (page: Page) => page.getByTestId('avatar-cropper-viewport')
const pictureInFrame = (page: Page) => page.getByTestId('avatar-cropper-image').locator('img')
const zoom = (page: Page) => page.getByRole('slider', { name: 'Zoom' })
const save = (page: Page) => page.getByTestId('avatar-cropper-save')
const swatch = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const toast = (page: Page) => page.getByTestId('toast-card')

/** Signs in as a new user and opens the profile. */
async function openProfile(
    page: Page,
    newMember: () => Promise<{ email: string; password: string }>
) {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Profile')
    await expect(preview(page)).toBeVisible()
}

async function uploadPhoto(page: Page, file: PictureFile): Promise<void> {
    await pickFile(uploadButton(page), file)
    await save(page).click()
    await expect(cropper(page)).toHaveCount(0)
}

const sizeOf = (image: Locator) =>
    image.evaluate(async (img: HTMLImageElement) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
    })

/** Moves the picture in the frame with the mouse. */
async function drag(page: Page, x: number, y: number): Promise<void> {
    const box = await frame(page).boundingBox()
    if (box === null) throw new Error('no frame')
    const [startX, startY] = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + x, startY + y, { steps: 8 })
    await page.mouse.up()
}

/** All of the cropper is on the screen, no part covers another one, and a pointer reaches each control. */
async function expectWholeCropper(page: Page): Promise<void> {
    const controls = [
        frame(page),
        zoom(page),
        save(page),
        page.getByTestId('avatar-cropper-cancel'),
    ]
    const title = cropper(page).getByText('Frame your photo')
    // The frame gets its size from the layout, so it can change one time more after a turn
    await expect(async () => {
        const parts = [...controls, cropper(page), title]
        for (const part of parts) await expect(part).toBeInViewport({ ratio: 1, timeout: 500 })
        const [frameBox, zoomBox, saveBox, cancelBox, dialogBox] = await Promise.all(
            parts.slice(0, 5).map(async part => {
                const box = await part.boundingBox()
                if (box === null) throw new Error('not on the screen')
                return { ...box, bottom: box.y + box.height, right: box.x + box.width }
            })
        )
        // Not too small to use
        expect(frameBox.width).toBeGreaterThanOrEqual(64)
        for (const footerBox of [saveBox, cancelBox]) {
            expect(frameBox.bottom).toBeLessThanOrEqual(footerBox.y)
            expect(zoomBox.bottom).toBeLessThanOrEqual(footerBox.y)
        }
        expect(cancelBox.right).toBeLessThanOrEqual(saveBox.x)
        expect(zoomBox.y >= frameBox.bottom || zoomBox.x >= frameBox.right).toBe(true)
        // The content is not larger than its sheet, which ends above the tab bar
        expect(saveBox.bottom).toBeLessThanOrEqual(dialogBox.bottom)
    }).toPass()
    for (const control of controls) await control.click({ trial: true })
}

/** The zoom and the drag work. Gives the colors in the frame after the drag. The zoom is 3 before and after. */
async function moveInCropper(page: Page) {
    await zoom(page).fill('2')
    await expect(zoom(page)).toHaveValue('2')
    await zoom(page).fill('3')
    const [before] = await colorsOf(frame(page))
    await drag(page, 0, -60)
    const after = await colorsOf(frame(page))
    expect(after[0][1]).toBeGreaterThan(before[1] + 5)
    return after
}

/** Holds each upload of the page until `end` or `refuse`. */
async function holdUploads(page: Page) {
    let answer = (_isRefused: boolean) => {}
    const answered = new Promise<boolean>(resolve => {
        answer = resolve
    })
    await page.route('**/api/files', async route => {
        if (!(await answered)) return route.continue()
        const error = { code: 'no_space', message: 'text of the server' }
        return route.fulfill({ status: 507, json: { error } })
    })
    return {
        arrived: page.waitForRequest('**/api/files'),
        end: () => answer(false),
        refuse: () => answer(true),
    }
}

/** Each write to `users` that the page sends. Call it before the page loads the app. */
function watchWrites(page: Page): string[] {
    const writes: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const { t, ops } = JSON.parse(String(payload))
            // The emoji picker saves the emoji of the user in another collection
            const isOfUser = t === 'write' && ops[0].collection === 'users'
            if (isOfUser) writes.push(JSON.stringify(ops))
        })
    )
    return writes
}

/** Each write that the server accepted, in the order of its answers. Call it before the page loads the app. */
function watchSaves(page: Page): string[] {
    const sent = new Map<string, string>()
    const saves: string[] = []
    page.on('websocket', socket => {
        socket.on('framesent', ({ payload }) => {
            const { t, id, ops } = JSON.parse(String(payload))
            if (t === 'write') sent.set(id, JSON.stringify(ops))
        })
        socket.on('framereceived', ({ payload }) => {
            const { t, id, ok } = JSON.parse(String(payload))
            const write = sent.get(id)
            if (t === 'writeResult' && ok && write) saves.push(write)
        })
    })
    return saves
}

const ofUsers = (saves: string[]) => saves.filter(save => save.includes('"collection":"users"'))

test('an emoji and a color show at once, and after a load of the page', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    await openProfile(page, newMember)
    await page.getByTestId('avatar-choose-emoji').click()
    await page.getByTestId('emoji-search').fill('dinosaur')
    await page.getByTestId('emoji-pick-1f996').click()
    await expect(preview(page)).toHaveText('🦖')

    await swatch(page, 'Green').click()
    await expect(swatch(page, 'Green')).toBeChecked()
    await page.keyboard.press('ArrowRight')
    await expect(swatch(page, 'Purple')).toBeChecked()
    await expect(swatch(page, 'Purple')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(swatch(page, 'Teal')).toBeFocused()
    // One stop of the Tab key for the group
    await page.keyboard.press('Shift+Tab')
    await expect(button(page, 'Remove')).toBeFocused()

    // A load of the page closes the connection, and the server then drops the writes that it did not do yet
    await expect.poll(() => saves.at(-1)).toContain('"teal"')
    await page.reload()
    await expectLetters(preview(page), '🦖', 'teal')
    await expectLetters(inRail(page), '🦖', 'teal')
    await expect(swatch(page, 'Teal')).toBeChecked()
})

test('a photo takes the place of the initials with one write, and "Remove" takes it away', async ({
    page,
    newMember,
}) => {
    const writes = watchWrites(page)
    // A load of the page closes the connection, and the server then drops the writes that it did not do yet
    const saves = watchSaves(page)
    await openProfile(page, newMember)
    await swatch(page, 'Pink').click()
    await expect(preview(page)).toHaveText('NU')
    await expect(button(page, 'Remove')).toHaveCount(0)
    await expect.poll(() => writes.length).toBe(1)

    await uploadPhoto(page, await drawPicture(page, { width: 40, height: 20 }))
    await expect(storedPicture(page)).toBeVisible()
    await expect(inRail(page).locator('img')).toBeVisible()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toContain('"avatar"')
    expect(writes[1]).toContain('"avatar_crop"')
    await expect.poll(() => ofUsers(saves).length).toBe(2)
    await page.reload()
    await expect(storedPicture(page)).toBeVisible()

    await page.getByTestId('avatar-choose-emoji').click()
    await page.getByTestId('emoji-search').fill('dinosaur')
    await page.getByTestId('emoji-pick-1f996').click()
    await expect.poll(() => writes.length).toBe(3)
    await expect(storedPicture(page)).toBeVisible()
    await button(page, 'Remove').press('Enter')
    await expect(preview(page)).toHaveText('NU')
    await expect(uploadButton(page)).toBeFocused()
    await expect.poll(() => writes.length).toBe(4)
    for (const field of ['"avatar"', '"avatar_crop"', '"avatar_emoji"']) {
        expect(writes[3]).toContain(field)
    }
    await expect.poll(() => ofUsers(saves).length).toBe(4)
    await page.reload()
    await expectLetters(preview(page), 'NU', 'pink')
})

// While a new photo is on its way, the row still has the old one: "Reposition" would open the old photo, and the end of
// the upload would undo "Remove"
test('"Reposition" and "Remove" are hidden until the upload ends', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    await uploadPhoto(page, await drawPicture(page, { width: 40, height: 40 }))
    await expect(button(page, 'Reposition')).toBeVisible()
    await expect(button(page, 'Remove')).toBeVisible()

    const upload = await holdUploads(page)
    await uploadPhoto(page, await drawPicture(page, { width: 60, height: 60 }))
    await upload.arrived
    await expect(page.getByText('Uploading your photo…')).toBeVisible()
    await expect(button(page, 'Reposition')).toHaveCount(0)
    await expect(button(page, 'Remove')).toHaveCount(0)
    // The same on a new view of the screen
    await openSettingsItem(page, 'About')
    await expect(preview(page)).toHaveCount(0)
    await openSettingsItem(page, 'Profile')
    await expect(preview(page)).toBeVisible()
    await expect(button(page, 'Reposition')).toHaveCount(0)

    upload.end()
    await button(page, 'Reposition').click()
    expect(await sizeOf(pictureInFrame(page))).toEqual([60, 60])
})

test('a photo of 3000 px is stored with 1024 px, and "Reposition" opens it with its crop', async ({
    page,
    newMember,
}) => {
    await openProfile(page, newMember)
    await uploadPhoto(page, await drawPicture(page, { width: 3000, height: 2000 }))
    // Not cut: the crop can show each part of the photo
    await expect.poll(() => sizeOf(storedPicture(page))).toEqual([384, 256])

    await button(page, 'Reposition').click()
    // Not the thumbnail, which is too small for a large zoom
    expect(await sizeOf(pictureInFrame(page))).toEqual([1024, 683])
    await zoom(page).fill('3')
    await save(page).click()
    await expect(cropper(page)).toHaveCount(0)
    await expect(button(page, 'Reposition')).toBeFocused()
    await expect(page.getByTestId('avatar-preview-image')).toHaveCSS('height', '288px')

    await page.reload()
    await button(page, 'Reposition').click()
    await expect(zoom(page)).toHaveValue('3')
    await zoom(page).fill('5')
    await page.getByTestId('avatar-cropper-cancel').click()
    await expect(cropper(page)).toHaveCount(0)
    await expect(page.getByTestId('avatar-preview-image')).toHaveCSS('height', '288px')
})

test('a file that is not a picture gives a message', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    const file = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }
    await pickFile(uploadButton(page), file)
    await expect(page.getByText('We could not read this picture')).toBeVisible()
    await expect(save(page)).toHaveCount(0)
    await expect(preview(page)).toHaveText('NU')
    await expect(uploadButton(page)).toBeEnabled()
    await expect(uploadButton(page)).toBeFocused()
})

for (const [shape, width, height] of [
    ['wide', 1200, 500],
    ['tall', 500, 1200],
] as const) {
    test(`a ${shape} picture shows the same part in the frame and in the circle`, async ({
        page,
        newMember,
    }) => {
        await openProfile(page, newMember)
        await pickFile(uploadButton(page), await drawPicture(page, { width, height }))
        const atStart = await colorsOf(frame(page))
        await zoom(page).fill('2.5')
        await drag(page, 70, -50)
        const inFrame = await colorsOf(frame(page))
        expect(inFrame).not.toEqual(atStart)
        await save(page).click()
        await expect(storedPicture(page)).toBeVisible()
        await expectColors(preview(page), inFrame)

        await button(page, 'Reposition').click()
        await expect(pictureInFrame(page)).toBeVisible()
        await expectColors(frame(page), inFrame)
    })
}

// Each band is as large as the frame at zoom 1, and the first and the last one are not in the middle square
for (const [shape, width, height, x, y] of [
    ['wide', 1600, 400, 150, 0],
    ['tall', 400, 1600, 0, 150],
] as const) {
    test(`the frame reaches the two ends of a ${shape} picture with no zoom`, async ({
        page,
        newMember,
    }) => {
        await openProfile(page, newMember)
        const photo = await drawPicture(page, { width, height, fill: 'bands' })
        await pickFile(uploadButton(page), photo)
        const [first, , , last] = BAND_COLORS.map(color => POINTS.map(() => color))
        const dragToEnd = async (direction: number) => {
            for (let step = 0; step < 8; step++) await drag(page, direction * x, direction * y)
        }
        await dragToEnd(1)
        await expectColors(frame(page), first)
        await save(page).click()
        await expect(storedPicture(page)).toBeVisible()
        await expectColors(preview(page), first)
        await page.reload()
        await expect(storedPicture(page)).toBeVisible()
        await expectColors(preview(page), first)

        await button(page, 'Reposition').click()
        await expect(pictureInFrame(page)).toBeVisible()
        await expectColors(frame(page), first)
        await dragToEnd(-1)
        await expectColors(frame(page), last)
        await save(page).click()
        await expectColors(preview(page), last)
    })
}

test('a photo of a camera that was held on its side is upright', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    const jpeg = await drawPicture(page, { width: 300, height: 200, type: 'image/jpeg' })
    await uploadPhoto(page, turnedByCamera(jpeg))
    await button(page, 'Reposition').click()
    expect(await sizeOf(pictureInFrame(page))).toEqual([200, 300])
    // The turn puts the left side of the drawing at the top, so red grows from top to bottom
    const [top, left, , right, bottom] = await colorsOf(frame(page))
    expect(bottom[0] - top[0]).toBeGreaterThan(50)
    expect(left[1] - right[1]).toBeGreaterThan(50)
})

test('a transparent WebP becomes a JPEG on white', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    const webp = await drawPicture(page, {
        width: 40,
        height: 30,
        type: 'image/webp',
        fill: 'nothing',
    })
    const upload = page.waitForRequest('**/api/files')
    await uploadPhoto(page, webp)
    expect(await (await upload).headerValue('content-type')).toBe('image/jpeg')
    await expect(storedPicture(page)).toBeVisible()
    await expectColors(preview(page), Array(5).fill([255, 255, 255]))
})

test('the keyboard frames and saves a photo', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    const png = await drawPicture(page, { width: 400, height: 400 })
    await pickFile(uploadButton(page), png)
    await expect(frame(page)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(zoom(page)).toBeFocused()
    for (let step = 0; step < 10; step++) await page.keyboard.press('ArrowRight')
    await expect(zoom(page)).toHaveValue('2')

    await page.keyboard.press('Shift+Tab')
    const [before] = await colorsOf(frame(page))
    for (let step = 0; step < 5; step++) {
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('ArrowUp')
    }
    // The picture goes to the left and up, so the frame shows a part more to the right and more to the bottom
    const inFrame = await colorsOf(frame(page))
    expect(inFrame[0][0]).toBeGreaterThan(before[0] + 10)
    expect(inFrame[0][1]).toBeGreaterThan(before[1] + 10)

    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(cropper(page)).toHaveCount(0)
    await expect(uploadButton(page)).toBeFocused()
    await expect(storedPicture(page)).toBeVisible()
    await expectColors(preview(page), inFrame)
})

test('a refused upload and a refused save tell the user, and the old picture stays', async ({
    page,
    newMember,
}) => {
    const writes = await holdWrites(page)
    await openProfile(page, newMember)
    await uploadPhoto(page, await drawPicture(page, { width: 40, height: 40, fill: '#0000ff' }))
    const blue = Array(5).fill([0, 0, 255])
    await expect(storedPicture(page)).toBeVisible()
    await expectColors(preview(page), blue)

    const red = await drawPicture(page, { width: 40, height: 40, fill: '#ff0000' })
    const upload = await holdUploads(page)
    await uploadPhoto(page, red)
    upload.refuse()
    await expect(toast(page)).toContainText('The server has no space left for this file.')
    await expect(button(page, 'Reposition')).toBeVisible()
    await expectColors(preview(page), blue)
    await page.unroute('**/api/files')
    await toast(page).getByRole('button').first().click()
    await expect(toast(page)).toHaveCount(0)

    writes.start()
    await uploadPhoto(page, red)
    await writes.arrived()
    // Until the save, the server gives no thumbnail of the new file
    await expectColors(preview(page), blue)
    await expect(page.getByText('Uploading your photo…')).toBeVisible()
    await writes.refuse('rule_denied')
    await expect(toast(page)).toContainText('You cannot change this avatar.')
    await expect(button(page, 'Remove')).toBeVisible()
    await expectColors(preview(page), blue)
})

// Each settings screen reads the row of the user, so the row stays in the store here. For the screens that do not, see
// use-avatar-editor.test.ts of the profile screen
test('a user can leave the screen while the photo uploads', async ({ page, newMember }) => {
    const writes = watchWrites(page)
    await page.setViewportSize(PHONE)
    await openProfile(page, newMember)
    const photo = await drawPicture(page, { width: 40, height: 40 })
    const upload = await holdUploads(page)
    await uploadPhoto(page, photo)
    await upload.arrived
    await openSettingsItem(page, 'About')
    await expect(preview(page)).toHaveCount(0)
    upload.end()
    await expect.poll(() => writes.length).toBe(1)
    await openSettingsItem(page, 'Profile')
    await expect(storedPicture(page)).toBeVisible()

    await page.unroute('**/api/files')
    const second = await holdUploads(page)
    await uploadPhoto(page, photo)
    await second.arrived
    await openSettingsItem(page, 'About')
    await expect(preview(page)).toHaveCount(0)
    second.refuse()
    await expect(toast(page)).toContainText('The server has no space left for this file.')
})

test('a picture that does not load cannot be framed', async ({ page, newMember }) => {
    await openProfile(page, newMember)
    await uploadPhoto(page, await drawPicture(page, { width: 40, height: 40 }))
    await expect(storedPicture(page)).toBeVisible()
    await page.route(/\/api\/files\/\w+\?/, route => route.abort())
    await button(page, 'Reposition').click()
    await expect(cropper(page).getByText('The picture did not load.')).toBeVisible()
    await expect(save(page)).toBeDisabled()
})

test('the browser keeps no picture of a closed dialog', async ({ page, newMember }) => {
    const kept = await countKeptPictures(page)
    await openProfile(page, newMember)
    const before = await kept()
    const photo = await drawPicture(page, { width: 40, height: 40 })

    await pickFile(uploadButton(page), photo)
    await expect(pictureInFrame(page)).toBeVisible()
    expect(await kept()).toBe(before + 1)
    await page.keyboard.press('Escape')
    await expect.poll(kept).toBe(before)

    await uploadPhoto(page, photo)
    await expect(storedPicture(page)).toBeVisible()
    await expect.poll(kept).toBe(before)

    await pickFile(uploadButton(page), photo)
    await expect(pictureInFrame(page)).toBeVisible()
    await page.goBack()
    await expect(preview(page)).toHaveCount(0)
    await expect.poll(kept).toBe(before)
})

// The buttons are larger for a finger, so less room stays for the frame
test.describe('on a small touch screen', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    // The dialog is a sheet there, which a drag down closes
    test('a drag moves the picture and not the sheet', async ({ page, newMember }) => {
        await openProfile(page, newMember)
        const targets = [
            uploadButton(page),
            page.getByTestId('avatar-choose-emoji'),
            swatch(page, 'Red'),
        ]
        await pickFile(uploadButton(page), await drawPicture(page, { width: 400, height: 400 }))
        await zoom(page).fill('3')
        const [before] = await colorsOf(frame(page))
        await drag(page, 0, 120)
        await expect(cropper(page)).toBeVisible()
        const inFrame = await colorsOf(frame(page))
        expect(inFrame[0][1]).toBeLessThan(before[1] - 10)
        for (const target of [zoom(page), save(page), page.getByTestId('avatar-cropper-cancel')]) {
            expect((await layoutSizeOf(target)).height).toBeGreaterThanOrEqual(44)
        }
        await save(page).click()
        await expect(cropper(page)).toHaveCount(0)
        await expect(storedPicture(page)).toBeVisible()
        await expectColors(preview(page), inFrame)
        for (const target of [...targets, button(page, 'Reposition'), button(page, 'Remove')]) {
            expect((await layoutSizeOf(target)).height).toBeGreaterThanOrEqual(44)
        }
    })

    for (const viewport of [
        { width: 667, height: 375 },
        { width: 568, height: 320 },
        { width: 320, height: 568 },
        { width: 780, height: 360 },
    ]) {
        test(`the whole dialog is on a screen of ${viewport.width}x${viewport.height}`, async ({
            page,
            newMember,
        }) => {
            await page.setViewportSize(viewport)
            await openProfile(page, newMember)
            await pickFile(uploadButton(page), await drawPicture(page, { width: 400, height: 400 }))
            await expectWholeCropper(page)
            expect((await layoutSizeOf(save(page))).height).toBeGreaterThanOrEqual(44)
            await save(page).click()
            await expect(cropper(page)).toHaveCount(0)
            await expect(storedPicture(page)).toBeVisible()
        })
    }
})

const PHONE_ON_ITS_SIDE = { width: PHONE.height, height: PHONE.width }

// On its side, a large phone is wide enough for a centered dialog. But an open dialog keeps the form that it opened
// with, because another form would mount the content again. So the sheet stays a sheet, until the next open.
test('a turn of the phone keeps the frame', async ({ page, newMember }) => {
    await page.setViewportSize(PHONE)
    await openProfile(page, newMember)
    const sheetHandle = page.getByTestId('sheet-handle')
    const photo = await drawPicture(page, { width: 400, height: 400 })
    await pickFile(uploadButton(page), photo)
    await zoom(page).fill('3')
    await drag(page, 0, 120)
    const atOpen = await colorsOf(frame(page))
    await expect(sheetHandle).toBeVisible()
    await page.setViewportSize(PHONE_ON_ITS_SIDE)
    await expectWholeCropper(page)
    await expect(sheetHandle).toBeVisible()
    await expect(zoom(page)).toHaveValue('3')
    await expectColors(frame(page), atOpen)
    const inFrame = await moveInCropper(page)
    await page.setViewportSize(PHONE)
    await expectWholeCropper(page)
    await expect(sheetHandle).toBeVisible()
    await expect(zoom(page)).toHaveValue('3')
    await expectColors(frame(page), inFrame)
    await save(page).click()
    await expect(storedPicture(page)).toBeVisible()
    await expectColors(preview(page), inFrame)
    await expect(cropper(page)).toHaveCount(0)

    // The next open takes the form of its size
    await page.setViewportSize(PHONE_ON_ITS_SIDE)
    await pickFile(uploadButton(page), photo)
    await expectWholeCropper(page)
    await expect(sheetHandle).toHaveCount(0)
})

test('a turn of a phone on its side keeps the frame', async ({ page, newMember }) => {
    await page.setViewportSize(PHONE_ON_ITS_SIDE)
    await openProfile(page, newMember)
    const sheetHandle = page.getByTestId('sheet-handle')
    await pickFile(uploadButton(page), await drawPicture(page, { width: 400, height: 400 }))
    await zoom(page).fill('3')
    await drag(page, 0, 60)
    const atOpen = await colorsOf(frame(page))
    await expect(sheetHandle).toHaveCount(0)
    await page.setViewportSize(PHONE)
    await expectWholeCropper(page)
    await expect(sheetHandle).toHaveCount(0)
    await expect(zoom(page)).toHaveValue('3')
    await expectColors(frame(page), atOpen)
    const inFrame = await moveInCropper(page)
    await save(page).click()
    await expect(storedPicture(page)).toBeVisible()
    await expectColors(preview(page), inFrame)
})

test.describe('with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('a drift down on the zoom does not move the sheet', async ({ page, newMember }) => {
        await openProfile(page, newMember)
        // The sheet is at rest at once, with no slide
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.reload()
        await expect(preview(page)).toBeVisible()
        await pickFile(uploadButton(page), await drawPicture(page, { width: 400, height: 400 }))
        await expect(save(page)).toBeInViewport({ ratio: 1 })
        const box = await zoom(page).boundingBox()
        if (box === null) throw new Error('no slider')
        const sheetTop = async () => (await cropper(page).boundingBox())?.y
        const atRest = await sheetTop()

        const finger = await page.context().newCDPSession(page)
        const touch = (type: 'touchStart' | 'touchMove', x: number, y: number) =>
            finger.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] })
        const [x, y] = [box.x + 10, box.y + box.height / 2]
        await touch('touchStart', x, y)
        for (let step = 1; step <= 10; step++) {
            await touch('touchMove', x + 12 * step, y + 15 * step)
        }
        await expect(zoom(page)).not.toHaveValue('1')
        expect(await sheetTop()).toBe(atRest)
        await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await expect(cropper(page)).toBeVisible()
        await save(page).click()
        await expect(storedPicture(page)).toBeVisible()
    })
})

test('while the browser reads a photo, the screen says so', async ({ page, newMember }) => {
    await page.addInitScript(() => {
        const { decode } = HTMLImageElement.prototype
        const gate = Promise.withResolvers<void>()
        Object.assign(window, { endReading: gate.resolve })
        HTMLImageElement.prototype.decode = async function () {
            await gate.promise
            return decode.call(this)
        }
    })
    await openProfile(page, newMember)
    await pickFile(uploadButton(page), await drawPicture(page, { width: 40, height: 40 }))
    await expect(page.getByText('Reading your photo…')).toBeVisible()
    await expect(uploadButton(page)).toBeDisabled()
    await page.evaluate(() => (window as unknown as { endReading: () => void }).endReading())
    await expect(cropper(page)).toBeVisible()
    await save(page).click()
    await expect(cropper(page)).toHaveCount(0)
    await expect(uploadButton(page)).toBeFocused()
    await expect(page.getByText('Reading your photo…')).toHaveCount(0)
})

test('a new frame of a photo that another page replaced is not saved', async ({
    page,
    newMember,
}) => {
    const writes = watchWrites(page)
    await openProfile(page, newMember)
    await uploadPhoto(page, await drawPicture(page, { width: 40, height: 40, fill: '#0000ff' }))
    const inRailNow = () => inRail(page).locator('img').getAttribute('src')
    const oldPhoto = (await inRailNow())?.split('?')[0] ?? 'none'
    await button(page, 'Reposition').click()
    await expect(pictureInFrame(page)).toBeVisible()
    await zoom(page).fill('3')

    const other = await page.context().newPage()
    await other.goto(page.url())
    await uploadPhoto(other, await drawPicture(other, { width: 40, height: 40, fill: '#ff0000' }))
    await expectColors(preview(other), Array(5).fill([255, 0, 0]))
    // The rail shows the new photo when this page has it
    await expect.poll(inRailNow).toContain('/thumb/')
    await expect.poll(inRailNow).not.toContain(oldPhoto)

    await save(page).click()
    await expect(cropper(page)).toHaveCount(0)
    await expect(toast(page)).toContainText('The new frame was not saved')
    expect(writes).toHaveLength(1)
    await expect(page.getByTestId('avatar-preview-image')).toHaveCSS('width', '96px')
})
