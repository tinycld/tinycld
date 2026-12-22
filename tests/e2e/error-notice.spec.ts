import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'

const PHONE = { width: 390, height: 844 }
const REFUSAL = 'This note is locked'

const notices = (page: Page) => page.getByTestId('toast-card')
const note = (page: Page) => page.getByTestId('start-note')

/**
 * Answers each write of the page with a refusal, in place of the server: no rule of the server refuses the one write
 * that the start page has, which is a write with no form.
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

test('a failure that no form shows gives one message', async ({ page }) => {
    await refuseWrites(page)
    await login(page)
    await expect(note(page)).not.toHaveText('Loading')
    const before = await note(page).innerText()

    await page.getByRole('button', { name: 'Save a note' }).click()
    await expect(notices(page)).toContainText('Something went wrong')
    await expect(notices(page)).toContainText(REFUSAL)
    await expect(page.getByTestId('toast-variant-error')).toHaveCount(1)
    await expect(note(page)).toHaveText(before)

    await page.getByRole('button', { name: 'Dismiss notification' }).click()
    await expect(notices(page)).toHaveCount(0)
})

test('the message is at the top of a phone and at the bottom of a wide window', async ({
    page,
}) => {
    await refuseWrites(page)
    await login(page)
    await expect(note(page)).not.toHaveText('Loading')
    await page.getByRole('button', { name: 'Save a note' }).click()
    await expect(notices(page)).toBeVisible()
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

test('no message of a user stays for the next one', async ({ page }) => {
    await refuseWrites(page)
    await login(page)
    await expect(note(page)).not.toHaveText('Loading')
    await page.getByRole('button', { name: 'Save a note' }).click()
    await expect(notices(page)).toBeVisible()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(notices(page)).toHaveCount(0)
})
