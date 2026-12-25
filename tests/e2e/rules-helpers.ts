// The rule builder and the list of the rules, for the specs about the triggers and actions of a package.
import type { Locator, Page } from '@playwright/test'
import { expect } from './harness/test'

export const button = (scope: Page | Locator, name: string | RegExp) =>
    scope.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name })

export const ruleBuilder = (page: Page) => page.getByTestId('rule-builder')
export const ruleRow = (page: Page, name: string) =>
    page.getByTestId('rule-row').filter({ has: page.getByText(name, { exact: true }) })
export const actionOption = (page: Page, ref: string) => page.getByTestId(`action-option-${ref}`)
export const param = (page: Page, key: string) => page.getByTestId(`rule-param-${key}`)

export async function newRule(page: Page, name: string, triggerRef: string) {
    await page.getByTestId('rule-new').click()
    await page.getByTestId('rule-name').fill(name)
    await button(page, /^Trigger: /).click()
    await page.getByTestId(`trigger-option-${triggerRef}`).click()
}

export async function addAction(page: Page, ref: string) {
    await button(page, 'add action').click()
    await actionOption(page, ref).click()
}

export async function saveRule(page: Page) {
    await page.getByTestId('rule-builder-save').click()
    await expect(ruleBuilder(page)).toHaveCount(0)
}

export async function chooseInMenu(page: Page, name: string, item: string) {
    await ruleRow(page, name).getByTestId('rule-row-menu').click()
    await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/**
 * Opens the two menus of a new rule that starts by hand, looks for the triggers of the package and for one of its
 * actions, and drops the rule.
 */
export async function expectOffered(page: Page, actionRef: string, isOffered: boolean) {
    const count = isOffered ? 1 : 0
    const [pkg] = actionRef.split(':')
    await page.getByTestId('rule-new').click()
    await button(page, /^Trigger: /).click()
    await expect(page.getByTestId('trigger-option-core:manual')).toBeVisible()
    await expect(page.getByTestId(`trigger-group-${pkg}`)).toHaveCount(count)
    await page.getByTestId('trigger-option-core:manual').click()
    await button(page, 'add action').click()
    await expect(actionOption(page, 'core:notify')).toBeVisible()
    await expect(actionOption(page, actionRef)).toHaveCount(count)
    await page.keyboard.press('Escape')
    await button(ruleBuilder(page), 'Cancel').click()
    await button(page.getByRole('dialog', { name: 'Discard changes?' }), 'Discard').click()
    await expect(ruleBuilder(page)).toHaveCount(0)
}
