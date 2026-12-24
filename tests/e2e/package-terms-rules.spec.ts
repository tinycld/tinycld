// The rules and a package whose terms are not accepted. `docs/automation.md` and the help topic "App terms" say it: the
// builder does not offer its triggers and actions, and the rules that have them already go on.
// This is the behavior of now. If the work of such a package must stop is a question that the owner did not answer yet:
// see "automatic work" in `CONVERSION.md`.
// The seed of `termsstub` has a declined decision. An acceptance is final, so the test that accepts has a server of its own.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, loginAs, openSettingsItem } from './helpers'
import {
    openTermsList,
    stubNav,
    stubState,
    stubTerms,
    TERMS_STUB,
    termsDialog,
    termsWaiting,
} from './package-terms-helpers'
import {
    addAction,
    chooseInMenu,
    expectOffered,
    newRule,
    param,
    ruleBuilder,
    ruleRow,
    saveRule,
} from './rules-helpers'

const SIGN = 'The terms of an app of this rule are not accepted. This does not stop the rule.'
const FEED = 'termsstub:feed'

interface RuleRow {
    trigger_ref: string
    actions: { uid: string; ref: string; params: Record<string, unknown> }[]
}

/** The rule, with the parts of `termsstub` in the place of those of `automationstub`. */
const withStubParts = (rule: RuleRow): RuleRow => ({
    ...rule,
    trigger_ref: rule.trigger_ref.replace('automationstub:gizmo-added', 'termsstub:feeding-added'),
    actions: rule.actions.map(action => {
        if (action.ref !== 'automationstub:add-gizmo') return action
        const { title, owner } = action.params
        return { ...action, ref: FEED, params: { food: title, owner } }
    }),
})

/**
 * A server has rules of a closed package when an update of the package brings new terms. No fixture has two versions, and
 * the builder does not offer the parts. So the user makes each rule with the parts of an open package, and they change on
 * the way to the server.
 *
 * So no test here covers the update that brings the new terms, or an app that is open since before it and knew the old
 * acceptance.
 */
const sendStubParts = (page: Page) =>
    page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            const isNewRule =
                frame.t === 'write' &&
                frame.ops[0].op === 'insert' &&
                frame.ops[0].collection === 'core/rules'
            if (isNewRule) frame.ops[0].row = withStubParts(frame.ops[0].row)
            server.send(isNewRule ? JSON.stringify(frame) : message)
        })
    })

const openRules = (page: Page) => openSettingsItem(page, 'Rules')

/** Runs the rule that feeds the stub. The other rule then has a run for each of the `foods`, the newest first. */
async function feed(page: Page, foods: string[]) {
    await chooseInMenu(page, 'Feed it', 'Run now')
    await expect(ruleRow(page, 'Tell me').getByTestId('rule-last-run')).toContainText('Ran')
    await chooseInMenu(page, 'Tell me', 'Run history')
    const runs = page.getByTestId('run-history').getByTestId('rule-run')
    await expect(runs).toHaveCount(foods.length)
    for (const [index, food] of foods.entries()) {
        const run = runs.nth(index)
        await expect(run).toContainText(`Food: ${food}`)
        await expect(run.getByTestId('run-result-ok')).toContainText('Send me a notification')
    }
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('run-history')).toHaveCount(0)
}

// A phone uses the same menus, the same text of a rule and the same list of the terms
test('a rule of a package with terms that are not accepted goes on, and a new one can have its parts after the owner agrees', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await sendStubParts(page)
    await login(page, { startAt: url })
    await openRules(page)
    await newRule(page, 'Tell me', 'automationstub:gizmo-added')
    await addAction(page, 'core:notify')
    await param(page, 'title').getByRole('textbox').fill('Fed')
    await saveRule(page)
    await newRule(page, 'Feed it', 'core:manual')
    await addAction(page, 'automationstub:add-gizmo')
    await param(page, 'title').getByRole('textbox').fill('Oats')
    await param(page, 'owner').getByRole('button').first().click()
    await page.getByRole('menuitem', { name: 'Test User', exact: true }).click()
    await saveRule(page)

    // The list has the rules as the server has them
    await page.reload()
    await expect(ruleRow(page, 'Tell me')).toContainText('The stub is fed · Send me a notification')
    await expect(ruleRow(page, 'Feed it')).toContainText('Run manually · Feed the stub')
    for (const name of ['Tell me', 'Feed it']) {
        await expect(ruleRow(page, name)).toContainText(SIGN)
    }
    // The signs say that the app knows the decision. Before that, the menus leave the package out in any case
    await expectOffered(page, FEED, false)
    await feed(page, ['Oats'])

    // The user can still change a rule that has the parts
    await chooseInMenu(page, 'Feed it', 'Edit')
    await expect(ruleBuilder(page)).toContainText('Feed the stub')
    await expect(param(page, 'food').getByRole('textbox')).toHaveValue('Oats')
    await param(page, 'food').getByRole('textbox').fill('Oats and milk')
    await saveRule(page)
    await expect(ruleRow(page, 'Feed it')).toContainText(SIGN)

    await openTermsList(page)
    await expect(stubState(page)).toHaveText('Declined')
    await stubTerms(page).click()
    await termsDialog(page).getByTestId('pkg-terms-dialog-agree').click()
    await expect(stubState(page)).toHaveText('Accepted')
    await expect(stubNav(page)).toBeVisible()

    await openRules(page)
    await expect(ruleRow(page, 'Feed it')).toContainText('Run manually · Feed the stub')
    await expect(page.getByText(SIGN)).toHaveCount(0)
    await expectOffered(page, FEED, true)
    await feed(page, ['Oats and milk', 'Oats'])
})

test('a member gets no part of the package for a new rule', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password, { startAt: TERMS_STUB.path })
    // The app knows the decision now. Before that, the menus leave the package out in any case
    await expect(termsWaiting(page)).toBeVisible()
    await openRules(page)
    await expectOffered(page, FEED, false)
    await expectOffered(page, 'automationstub:add-gizmo', true)
})
