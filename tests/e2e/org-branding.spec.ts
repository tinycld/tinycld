// Settings → Branding: the name, the logo and the color of the organization. A test that saves has a server of its own,
// because other specs of the worker look at the name.
import type { Browser, Locator, Page } from '@playwright/test'
import { newMemberOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import { holdWrites } from './held-writes'
import {
    login,
    loginAs,
    openSettingsItem,
    openUserMenu,
    PHONE,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'
import {
    countKeptPictures,
    drawPicture,
    expectColors,
    type PictureFile,
    pickFile,
} from './pictures'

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
    // full load: the first load of a new browser context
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
    // The second one has more bytes than the field of the schema takes, and the person reads the same reason
    for (const letters of [256, 2000]) {
        await nameInput(page).fill('Harbor')
        await expect(page.getByText('The name can have at most 255 characters.')).toHaveCount(0)
        await nameInput(page).fill('🦷'.repeat(letters))
        await nameInput(page).press('Enter')
        await expect(page.getByText('The name can have at most 255 characters.')).toBeVisible()
    }
    await expect(page).toHaveTitle('TinyCld: Test Organization — Settings — Branding')
})

test('refuses a color that is not # and six hex digits', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Branding')
    // More bytes than the field of the schema takes
    await colorInput(page).fill(`#${'0'.repeat(100)}`)
    await colorSave(page).click()
    await expect(page.getByText('Enter # and six hex digits, like #0d9488')).toBeVisible()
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
    // full load: the first load of a second tab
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
    const nameNote = page.getByTestId('org-name-input-note')
    await expect(nameNote).toHaveText('Another person changed this to Acme')
    await expect(page.getByTestId('brand-color-input-note')).toHaveCount(0)
    await nameSave(page).click()
    await expect(nameNote).toHaveCount(0)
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

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const uploadLogo = (page: Page) => page.getByTestId('avatar-upload')
const preview = (page: Page) => page.getByTestId('avatar-preview')
const cropper = (page: Page) => page.getByRole('dialog', { name: 'Frame your logo' })
const pictureInFrame = (page: Page) => page.getByTestId('avatar-cropper-image').locator('img')
const saveCrop = (page: Page) => page.getByTestId('avatar-cropper-save')
const zoom = (page: Page) => page.getByRole('slider', { name: 'Zoom' })
const toast = (page: Page) => page.getByTestId('toast-card')
const railLogo = (page: Page) => page.getByTestId('nav-home').getByTestId('org-logo')
const drawerLogo = (page: Page) => page.getByTestId('more-drawer').getByTestId('org-logo')
const signInLogo = (page: Page) => page.getByTestId('sign-in-org').getByTestId('org-logo')

const BLUE = Array(5).fill([0, 0, 255])
const RED = Array(5).fill([255, 0, 0])
const squareOf = (page: Page, fill: string) => drawPicture(page, { width: 40, height: 40, fill })

/** The uploads of the page, and its writes to the branding. Call it before the page loads the app. */
function watchLogo(page: Page) {
    const uploads: string[] = []
    const writes: string[] = []
    page.on('request', request => {
        const isUpload = request.method() === 'POST' && request.url().endsWith('/api/files')
        if (isUpload) uploads.push(request.headers()['content-type'])
    })
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const { t, ops } = JSON.parse(String(payload))
            const isOfBranding = t === 'write' && ops[0].collection === 'core/org_branding'
            if (isOfBranding) writes.push(JSON.stringify(ops))
        })
    )
    return { uploads, writes }
}

async function chooseLogo(page: Page, file: PictureFile): Promise<void> {
    await pickFile(uploadLogo(page), file)
    await saveCrop(page).click()
    await expect(cropper(page)).toHaveCount(0)
}

/** The picture is loaded. Gives the path of its file, with no signature and no size. */
async function fileIn(logo: Locator): Promise<string> {
    const image = logo.locator('img')
    const loadedWidth = () => image.evaluate((img: HTMLImageElement) => img.naturalWidth)
    await expect.poll(loadedWidth).toBeGreaterThan(0)
    const src = (await image.getAttribute('src')) ?? ''
    return src.replace(/^.*(\/api\/files\/\w+)\/thumb.*$/, '$1')
}

/** The radius of the corners as a part of the width: 0.5 or more is a circle. */
const roundingOf = (element: Locator) =>
    element.evaluate((box: HTMLElement) => {
        const radius = Number.parseFloat(getComputedStyle(box).borderTopLeftRadius)
        return radius / box.offsetWidth
    })

for (const [size, viewport] of [
    ['a wide screen', undefined],
    ['a phone', PHONE],
] as const) {
    test(`on ${size}, a new logo shows in the app and to a visitor, and goes away again`, async ({
        page,
        browser,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const { uploads, writes } = watchLogo(page)
        if (viewport) await page.setViewportSize(viewport)
        await openAsAdmin(page, server)
        await expect(preview(page)).toHaveText('TO')
        await expect(button(page, 'Reposition')).toHaveCount(0)
        await expect(button(page, 'Remove')).toHaveCount(0)

        await chooseLogo(page, await drawPicture(page, { width: 1, height: 1, fill: '#0000ff' }))
        const stored = await fileIn(preview(page))
        expect(uploads).toEqual(['image/png'])
        // One write: with two, a visitor would get the new logo with the old frame
        expect(writes).toHaveLength(1)
        expect(writes[0]).toContain('"logo"')
        expect(writes[0]).toContain('"logo_crop"')

        /** The logo of the frame of the app, which is in the drawer of a phone. */
        const inShell = async (check: (logo: Locator) => Promise<unknown>) => {
            if (!viewport) return check(railLogo(page))
            await openUserMenu(page)
            await check(drawerLogo(page))
            await button(page, 'Close menu').click()
            await expect(page.getByTestId('more-drawer')).toHaveCount(0)
        }
        await inShell(async logo => {
            expect(await fileIn(logo)).toBe(stored)
            expect(await roundingOf(logo)).toBeCloseTo(0.32)
        })
        const context = await browser.newContext()
        const visitor = await context.newPage()
        // full load: the first load of a new browser context
        await visitor.goto(server.url)
        expect(await fileIn(signInLogo(visitor))).toBe(stored)

        await button(page, 'Reposition').click()
        await expect(pictureInFrame(page)).toBeVisible()
        expect(await roundingOf(page.getByTestId('avatar-cropper-viewport'))).toBeCloseTo(0.32)
        await zoom(page).fill('3')
        await saveCrop(page).click()
        await expect(cropper(page)).toHaveCount(0)
        await expect(page.getByTestId('avatar-preview-image')).toHaveCSS('width', '288px')
        const shellSize = viewport ? 28 : 32
        await inShell(logo =>
            expect(logo.getByTestId('org-logo-image')).toHaveCSS('width', `${3 * shellSize}px`)
        )
        expect(uploads).toHaveLength(1)
        expect(writes).toHaveLength(2)
        expect(writes[1]).not.toContain('"logo"')
        await visitor.reload()
        const pictureOf = (logo: Locator) => logo.getByTestId('org-logo-image')
        await expect(pictureOf(signInLogo(visitor))).toHaveCSS('width', `${3 * 44}px`)
        await signInWith(visitor, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
        await expect(pictureOf(railLogo(visitor))).toHaveCSS('width', `${3 * 32}px`)
        expect(await fileIn(railLogo(visitor))).toBe(stored)
        await signOut(visitor)

        await button(page, 'Remove').click()
        await expect(preview(page)).toHaveText('TO')
        await expect(uploadLogo(page)).toBeFocused()
        await inShell(logo => expect(logo).toHaveText('TO'))
        await visitor.reload()
        await expect(signInLogo(visitor)).toHaveText('TO')
        await context.close()
    })
}

test('a file that is no picture gives a reason and changes nothing', async ({ page }) => {
    const { uploads, writes } = watchLogo(page)
    await login(page)
    await openSettingsItem(page, 'Branding')
    const file = { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }
    await pickFile(uploadLogo(page), file)
    await expect(toast(page)).toContainText('We could not read this picture')
    await expect(cropper(page)).toHaveCount(0)
    await expect(preview(page)).toHaveText('TO')
    await expect(uploadLogo(page)).toBeEnabled()
    expect([...uploads, ...writes]).toEqual([])
})

test('a large logo is stored with 512 px, and stays transparent', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { uploads } = watchLogo(page)
    await openAsAdmin(page, server)
    await chooseLogo(page, await drawPicture(page, { width: 3000, height: 1500, fill: 'nothing' }))
    await button(page, 'Reposition').click()
    const picture = await pictureInFrame(page).evaluate(async (img: HTMLImageElement) => {
        await img.decode()
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        context?.drawImage(img, 0, 0)
        const alpha = context?.getImageData(5, 5, 1, 1).data[3]
        return { width: img.naturalWidth, height: img.naturalHeight, alpha }
    })
    expect(picture).toEqual({ width: 512, height: 256, alpha: 0 })
    expect(uploads).toEqual(['image/png'])
})

test('a new logo shows after one that did not load', async ({ page, startSecondServer }) => {
    const server = await startSecondServer('test-branding')
    let failing = ''
    await page.route(/\/api\/files\/\w+\/thumb\//, route => {
        // The first file that the page asks for is the logo of the seed
        const [file] = route
            .request()
            .url()
            .match(/\/api\/files\/\w+/) ?? ['']
        failing ||= file
        return file === failing ? route.fulfill({ status: 404 }) : route.continue()
    })
    await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, { startAt: server.url })
    await openSettingsItem(page, 'Branding')
    await expect(preview(page)).toHaveText('TO')
    await expect(railLogo(page)).toHaveText('TO')
    await chooseLogo(page, await squareOf(page, '#0000ff'))
    const stored = await fileIn(preview(page))
    expect(stored).not.toBe(failing)
    expect(await fileIn(railLogo(page))).toBe(stored)
    await expectColors(railLogo(page), BLUE)
})

test('after a refused save the old logo stays, and "Try again" uploads nothing', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { uploads } = watchLogo(page)
    const writes = await holdWrites(page)
    await openAsAdmin(page, server)
    await chooseLogo(page, await squareOf(page, '#0000ff'))
    await expectColors(preview(page), BLUE)

    writes.start()
    await chooseLogo(page, await squareOf(page, '#ff0000'))
    await writes.arrived()
    // Until the save, the server gives no thumbnail of the new file
    await expectColors(preview(page), BLUE)
    await expect(page.getByText('Uploading your logo…')).toBeVisible()
    await expect(button(page, 'Reposition')).toHaveCount(0)
    await expect(button(page, 'Remove')).toHaveCount(0)
    await writes.refuse('rule_denied')
    await expect(toast(page)).toContainText('You cannot change the logo.')
    await expect(page.getByText('Your new logo is not saved.')).toBeVisible()
    await expectColors(preview(page), BLUE)
    await expectColors(railLogo(page), BLUE)
    expect(uploads).toHaveLength(2)

    writes.stop()
    await button(page, 'Try again').click()
    await expectColors(preview(page), RED)
    await expectColors(railLogo(page), RED)
    await expect(button(page, 'Try again')).toHaveCount(0)
    await expect(uploadLogo(page)).toBeFocused()
    expect(uploads).toHaveLength(2)
})

test('when the server deleted the file before the save, "Try again" uploads it again', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { uploads } = watchLogo(page)
    const writes = await holdWrites(page)
    await openAsAdmin(page, server)
    writes.start()
    await chooseLogo(page, await squareOf(page, '#ff0000'))
    await writes.refuse('invalid_row')
    await expect(toast(page)).toContainText('The server did not take this logo.')
    await expect(preview(page)).toHaveText('TO')
    expect(uploads).toHaveLength(1)

    writes.stop()
    await button(page, 'Try again').click()
    await expectColors(preview(page), RED)
    await expect(button(page, 'Try again')).toHaveCount(0)
    expect(uploads).toHaveLength(2)
})

/** `surface-secondary`, which is also behind the picture in the frame. */
const SURFACES = [
    ['light', [248, 250, 252]],
    ['dark', [18, 24, 40]],
] as const

/** In light, the surface is almost the color of the page. So the pixels alone do not show that it is there. */
async function expectSurface(logo: Locator): Promise<void> {
    for (const [colorScheme, surface] of SURFACES) {
        await logo.page().emulateMedia({ colorScheme })
        await expectColors(logo, Array(5).fill(surface))
        await expect(logo).toHaveCSS('background-color', `rgb(${surface.join(', ')})`)
    }
}

test('the neutral surface of the frame is behind a transparent logo', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    const colorOf = (logo: Locator) =>
        logo.evaluate(element => getComputedStyle(element).backgroundColor)
    const colorOfInitials = await colorOf(preview(page))
    const clear = await drawPicture(page, { width: 40, height: 40, fill: 'nothing' })
    await chooseLogo(page, clear)
    await fileIn(preview(page))
    await expectSurface(preview(page))
    await fileIn(railLogo(page))
    await expectSurface(railLogo(page))
    await button(page, 'Reposition').click()
    await expect(pictureInFrame(page)).toBeVisible()
    await expectSurface(page.getByTestId('avatar-cropper-viewport'))
    await button(page, 'Cancel').click()
    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await fileIn(drawerLogo(page))
    await expectSurface(drawerLogo(page))
    await button(page, 'Close menu').click()
    await button(page, 'Remove').click()
    await expect(preview(page)).toHaveText('TO')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => colorOf(preview(page))).toBe(colorOfInitials)

    await chooseLogo(page, clear)
    await fileIn(preview(page))
    await signOut(page)
    await fileIn(signInLogo(page))
    await expectSurface(signInLogo(page))
})

test('after a refused upload, "Try again" sends the logo again', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const kept = await countKeptPictures(page)
    await openAsAdmin(page, server)
    const before = await kept()
    await page.route('**/api/files', route =>
        route.fulfill({ status: 507, json: { error: { code: 'no_space', message: 'text' } } })
    )
    const red = await squareOf(page, '#ff0000')
    await chooseLogo(page, red)
    await expect(toast(page)).toContainText('The server has no space left for this file.')
    await expect(preview(page)).toHaveText('TO')
    // For the next try
    expect(await kept()).toBe(before + 1)
    await openSettingsItem(page, 'About')
    await expect.poll(kept).toBe(before)

    await openSettingsItem(page, 'Branding')
    await expect(button(page, 'Try again')).toHaveCount(0)
    await chooseLogo(page, red)
    await expect(button(page, 'Try again')).toBeVisible()
    await page.unroute('**/api/files')
    await button(page, 'Try again').click()
    await expectColors(preview(page), RED)
    await expect.poll(kept).toBe(before)
})

test('of two managers, the frame of one does not move the new logo of the other', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { writes } = watchLogo(page)
    await openAsAdmin(page, server)
    await chooseLogo(page, await squareOf(page, '#0000ff'))
    const first = await fileIn(preview(page))
    await button(page, 'Reposition').click()
    await expect(pictureInFrame(page)).toBeVisible()
    await zoom(page).fill('3')

    const context = await browser.newContext()
    const other = await context.newPage()
    await openAsAdmin(other, server)
    await expectColors(preview(other), BLUE)
    await chooseLogo(other, await squareOf(other, '#ff0000'))
    // The preview below the dialog shows when this page has the new logo
    await expect(async () => expect(await fileIn(preview(page))).not.toBe(first)).toPass()

    await saveCrop(page).click()
    await expect(toast(page)).toContainText('The new frame was not saved')
    expect(writes).toHaveLength(1)
    await expect(page.getByTestId('avatar-preview-image')).toHaveCSS('width', '96px')
    await expectColors(preview(page), RED)
    await context.close()
})

test('a manager can leave the screen while the logo uploads', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await openAsAdmin(page, server)
    const held = Promise.withResolvers<void>()
    await page.route('**/api/files', async route => {
        await held.promise
        await route.continue()
    })
    const arrived = page.waitForRequest('**/api/files')
    await chooseLogo(page, await squareOf(page, '#0000ff'))
    await arrived
    await openSettingsItem(page, 'About')
    await expect(preview(page)).toHaveCount(0)
    held.resolve()
    await expectColors(railLogo(page), BLUE)
    await openSettingsItem(page, 'Branding')
    await expectColors(preview(page), BLUE)
    await expect(nameInput(page)).toHaveValue('Test Organization')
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
