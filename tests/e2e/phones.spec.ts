// "Your phones" of the notification settings. No browser is a phone, so a session with no page registers them, as the
// native app does. Not covered: the parts for the phone itself, which only the native app has.
import type { Page } from '@playwright/test'
import { signInOnDevice } from './harness/accounts'
import { expect, test } from './harness/test'
import { loginAs, openSettingsItem } from './helpers'

const rows = (page: Page) => page.getByTestId('phone-row')
const iphone = (page: Page) => rows(page).filter({ hasText: 'iPhone or iPad' })

const phoneOf = (platform: 'ios' | 'android') => ({
    platform,
    token: crypto.randomUUID().replaceAll('-', '').repeat(2),
    bundle: 'org.tinycld.app',
    environment: 'production' as const,
})

test('a user removes a lost phone from a browser', async ({ page, server, newMember }) => {
    const member = await newMember()
    const auth = await signInOnDevice(server, member)
    await auth.push.registerDevice(phoneOf('ios'))
    const kept = await auth.push.registerDevice(phoneOf('android'))
    await loginAs(page, member.email, member.password)
    await openSettingsItem(page, 'Notifications')
    await expect(rows(page)).toHaveCount(2)
    await expect(iphone(page)).toContainText('Last seen')

    await iphone(page).getByRole('button', { name: 'Remove iPhone or iPad' }).click()
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('Android phone')
    expect((await auth.push.devices()).map(({ id }) => id)).toEqual([kept.id])

    // It went away meanwhile, which is what the user wants
    await auth.push.removeDevice(kept.id)
    await rows(page).getByRole('button', { name: 'Remove Android phone' }).click()
    await expect(rows(page)).toHaveCount(0)
    await expect(page.getByText('No phone gets your notifications.')).toBeVisible()
})

test('the list that did not load says so, and a new try shows it', async ({ page, newMember }) => {
    const member = await newMember()
    await page.route('**/api/push/devices', route => route.abort())
    await loginAs(page, member.email, member.password)
    await openSettingsItem(page, 'Notifications')
    const failure = page.getByTestId('phones-failure')
    await expect(failure).toBeVisible()
    await page.unroute('**/api/push/devices')
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('No phone gets your notifications.')).toBeVisible()
    await expect(failure).toHaveCount(0)
})
