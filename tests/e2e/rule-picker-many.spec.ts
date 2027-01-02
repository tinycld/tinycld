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

// The server refuses a text that finds more than it looks at. That takes millions of rows, so this answers for it
async function refuseSearchOf(page: Page, refused: string) {
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        server.onMessage(message => socket.send(message))
        socket.onMessage(message => {
            const { t, id, n, search: asked } = JSON.parse(String(message))
            if (t !== 'sub' || asked?.text !== refused) return server.send(message)
            const text = 'the search reads too many rows; narrow the search'
            const error = { t: 'error', code: 'too_many_rows', message: text, limit: 'search' }
            socket.send(JSON.stringify({ ...error, id, n }))
        })
    })
}

test('a text that the server refuses asks for more, with no old rows', async ({ page }) => {
    await refuseSearchOf(page, 'gizmo')
    await openGizmos(page, 'Refused text')
    await search(page).fill('zulu')
    await expect(page.getByRole('menuitem')).toHaveText(['Zulu gizmo'])
    await search(page).fill('gizmo')
    await expect(page.getByText('Type more to get fewer')).toBeVisible()
    await expect(page.getByRole('menuitem')).toHaveCount(0)
    await expect(page.getByText('The list did not load.')).toHaveCount(0)
})

test('a text with no match says what the search finds', async ({ page }) => {
    await openGizmos(page, 'No match')
    // The end of a word, which the search does not find
    await search(page).fill('ulu')
    await expect(page.getByText('No name has a word that starts with this text')).toBeVisible()
})

test('the chosen gizmo has its second line only when its title is not clear', async ({ page }) => {
    await openGizmos(page, 'Picks one of two')
    await search(page).fill('copy')
    await page.getByRole('menuitem', { name: /Twin of Alpha gizmo/ }).click()
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Copy gizmo · Twin of Alpha gizmo')
    await gizmo(page).click()
    await search(page).fill('solo')
    await page.getByRole('menuitem', { name: /Solo gizmo/ }).click()
    await expect(gizmo(page)).toHaveAccessibleName('Gizmo: Solo gizmo')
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
