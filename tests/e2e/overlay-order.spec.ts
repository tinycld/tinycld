// On a phone, a sheet rests on the tab bar, in the frame of the app. A centered dialog is above that frame, so a sheet that
// opens while the dialog is open must go above it too, or nobody can press it. `layer-order.test.ts` has each pair.
import { expect, test } from './harness/test'
import { loginAs, openSettingsItem, PHONE } from './helpers'
import { drawPicture } from './pictures'

test.use({ viewport: PHONE })

test('a sheet that opens while the search of the help is open is above it, and closes first', async ({
    page,
    newMember,
}) => {
    const search = page.getByRole('dialog', { name: 'Search help' })
    const cropper = page.getByRole('dialog', { name: 'Frame your photo' })
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Profile')
    const picture = await drawPicture(page, { width: 400, height: 300 })

    // The page waits for the file, and then opens the sheet
    const opened = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Upload photo', exact: true }).click()
    const chooser = await opened
    await page.keyboard.press('ControlOrMeta+/')
    await expect(search).toBeVisible()
    await chooser.setFiles(picture)

    await expect(cropper).toBeInViewport({ ratio: 1 })
    const zoom = cropper.getByRole('slider', { name: 'Zoom' })
    await expect(zoom).toHaveValue('1')
    // A press in the middle of the track
    await zoom.click()
    await expect(zoom).not.toHaveValue('1')

    await page.keyboard.press('Escape')
    await expect(cropper).toHaveCount(0)
    await expect(search).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
})
