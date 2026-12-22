import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openUserMenu, PHONE } from './helpers'

/** Each error of the page from its start: also one that an error boundary catches and draws for one moment only. */
function recordErrors(page: Page): string[] {
    const errors: string[] = []
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', error => errors.push(String(error)))
    return errors
}

const WAYS_BACK = {
    'the control of the page': (page: Page) => page.getByTestId('connect-back').click(),
    'the back button of the browser': (page: Page) => page.goBack(),
}

// The page of the servers is public: it is outside the sign-in gate and has no records. A page that shows there for one
// moment without them throws.
for (const viewport of [PHONE, { width: 1280, height: 720 }]) {
    for (const [name, goBack] of Object.entries(WAYS_BACK)) {
        test(`at ${viewport.width} px, ${name} leads from a public page into the app with no error`, async ({
            page,
        }) => {
            const errors = recordErrors(page)
            // Only the More drawer has a link to the page of the servers
            await page.setViewportSize(PHONE)
            await login(page, {
                startAt: '/a/settings',
                landed: page.getByTestId('settings-index'),
            })
            await openUserMenu(page)
            await page.getByTestId('drawer-add-server').click()
            await expect(page.getByTestId('connect-back')).toBeVisible()
            await page.setViewportSize(viewport)

            await goBack(page)
            await expect(page.getByTestId('settings-index')).toBeVisible()
            await expect(page.getByTestId('connect-back')).toHaveCount(0)
            expect(errors).toEqual([])
        })
    }
}
