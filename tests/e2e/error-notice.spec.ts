import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { layoutSizeOf, login, PHONE, signOut } from './helpers'

const REFUSAL = 'This choice is locked'

const notices = (page: Page) => page.getByTestId('toast-card')
const systemTheme = (page: Page) => page.getByTestId('theme-system')

/**
 * Answers each write of the page with a refusal, in place of the server: no rule of the server refuses the choice of a
 * theme, which is the write with no form that the page Appearance has.
 */
async function refuseWrites(page: Page): Promise<void> {
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t !== 'write') {
                server.send(message)
                return
            }
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: REFUSAL }
            socket.send(JSON.stringify(answer))
        })
    })
}

/** Signs in and chooses a theme, which the server refuses. */
async function failToSave(page: Page): Promise<void> {
    await refuseWrites(page)
    await login(page, { startAt: '/a/settings/appearance' })
    await expect(systemTheme(page)).toBeChecked()
    await page.getByTestId('theme-dark').click()
    await expect(notices(page)).toBeVisible()
}

test('a failure that no form shows gives one message', async ({ page }) => {
    await failToSave(page)
    await expect(notices(page)).toContainText('Something went wrong')
    await expect(notices(page)).toContainText(REFUSAL)
    await expect(page.getByTestId('toast-variant-error')).toHaveCount(1)
    await expect(systemTheme(page)).toBeChecked()

    await page.getByRole('button', { name: 'Dismiss notification' }).click()
    await expect(notices(page)).toHaveCount(0)
})

test('the message is at the top of a phone and at the bottom of a wide window', async ({
    page,
}) => {
    await failToSave(page)
    const middle = async () => {
        const box = await notices(page).boundingBox()
        const height = page.viewportSize()?.height
        return box && height ? (box.y + box.height / 2) / height : null
    }
    await expect.poll(middle).toBeGreaterThan(0.5)

    await page.setViewportSize(PHONE)
    await expect.poll(middle).toBeLessThan(0.5)
    const box = await notices(page).boundingBox()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width)
})

const dismiss = (page: Page) => page.getByRole('button', { name: 'Dismiss notification' })

test.describe('with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('the control that closes the message is 44 px, inside the card', async ({ page }) => {
        await failToSave(page)
        const size = await layoutSizeOf(dismiss(page))
        expect(size.width).toBeGreaterThanOrEqual(44)
        expect(size.height).toBeGreaterThanOrEqual(44)

        const target = await dismiss(page).boundingBox()
        const card = await notices(page).boundingBox()
        if (target === null || card === null) throw new Error('the message is not there')
        expect(target.x + target.width).toBeLessThanOrEqual(card.x + card.width)
        expect(target.y).toBeGreaterThanOrEqual(card.y)
        expect(target.y + target.height).toBeLessThanOrEqual(card.y + card.height)
        await dismiss(page).tap()
        await expect(notices(page)).toHaveCount(0)
    })
})

test('with a mouse, the control that closes the message stays small', async ({ page }) => {
    await failToSave(page)
    expect((await layoutSizeOf(dismiss(page))).height).toBeLessThan(44)
})

test('no message of a user stays for the next one', async ({ page }) => {
    await failToSave(page)
    await signOut(page)
    await expect(notices(page)).toHaveCount(0)
})
