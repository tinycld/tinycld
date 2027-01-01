// A helper for the specs of this package, as a feature has one. The step "tsc of the fixture packages" of `check`
// compiles it, so it proves that the types of the e2e helpers of core are good in the project of a feature.
import type { Page } from '@playwright/test'
import { expect, login } from '@tinycld/core/e2e-helpers'

export async function openSharePage(page: Page, url: string) {
    await login(page, { startAt: url })
    await expect(page.getByRole('heading').first()).toBeVisible()
}
