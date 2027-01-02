// The picker of the rule builder with more records than one query has: the seed `test-manygizmos` of `automationstub`.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem } from './helpers'
import { addAction, button, newRule, param } from './rules-helpers'

test.use({ seedEnv: 'test-manygizmos' })

const gizmo = (page: Page) => button(param(page, 'gizmo'), /^Gizmo: /)
const search = (page: Page) => page.getByRole('textbox', { name: 'Search' })

async function openGizmos(page: Page, rule: string) {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await newRule(page, rule, 'automationstub:gizmo-paired')
    await addAction(page, 'automationstub:follow-gizmo')
    await gizmo(page).click()
}

test('the search finds each gizmo, and says when there are more', async ({ page }) => {
    await openGizmos(page, 'Picks among many')
    const more = page.getByText('Type more to get fewer')
    await expect(page.getByRole('menuitem')).toHaveCount(50)
    await expect(more).toBeVisible()
    await search(page).fill('bulk')
    await expect(page.getByRole('menuitem').first()).toContainText('Bulk gizmo')
    await expect(more).toBeVisible()
    // Past the first 1,000 titles
    await search(page).fill('zulu')
    await expect(page.getByRole('menuitem')).toHaveText(['Zulu gizmo'])
    await expect(more).toHaveCount(0)
    await page.getByRole('menuitem').click()
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Zulu gizmo')
})

test('two gizmos with one title have a second line', async ({ page }) => {
    await openGizmos(page, 'Picks a copy')
    await search(page).fill('copy')
    await expect(page.getByRole('menuitem')).toHaveCount(2)
    for (const twin of ['Alpha gizmo', 'Beta gizmo']) {
        const name = new RegExp(`Copy gizmo.*Twin of ${twin}`)
        await expect(page.getByRole('menuitem', { name })).toBeVisible()
    }
})
