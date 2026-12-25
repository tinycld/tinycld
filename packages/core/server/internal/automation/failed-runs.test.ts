import type { Tx } from 'ferrobase:server'
import { countFailure } from '@tinycld/core/server/internal/automation/failed-runs'
import type { ActionResult, Rule } from '@tinycld/core/server/internal/automation/runs'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { expect, test, vi } from 'vitest'

const result = (status: ActionResult['status']): ActionResult => ({ ref: 'gadgets:stub', status })

async function count(
    given: Partial<Rule> & { enabled: boolean; failed_runs: number },
    results: ActionResult[],
    owner: { id: string; role?: string } | null = { id: 'ada', role: 'admin' },
    noticeError?: Error | null
) {
    const rule = { id: 'r', name: 'My rule', scope: 'personal', owner: 'ada', ...given }
    const update = vi.fn(async (_collection: string, _id: string, set: object) => ({
        ...rule,
        ...set,
        _version: 7,
    }))
    const warn = vi.fn()
    const error = vi.fn()
    const notify = { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() }
    if (noticeError !== undefined) notify.notifyUsers.mockRejectedValue(noticeError)
    const aggregate = aggregateUsers(() => (owner === null ? [] : [owner]))
    const tx = { update, aggregate } as unknown as Tx
    await countFailure(tx, rule as Rule, results, {
        log: { warn, error },
        notify,
    } as unknown as Parameters<typeof countFailure>[3])
    return {
        changes: update.mock.calls.map(([, , set]) => set),
        warnings: warn.mock.calls,
        errors: error.mock.calls,
        toUsers: notify.notifyUsers.mock.calls,
        toAdministrators: notify.notifyAdministrators.mock.calls,
    }
}

const failed = [result('error'), result('error')]
const LAST = { enabled: true, failed_runs: 19 }
const none = { changes: [], warnings: [], errors: [], toUsers: [], toAdministrators: [] }
const REQUEST = {
    type: 'automation_disabled',
    title: 'A rule was turned off',
    body: '“My rule” failed 20 times in a row and is now off. To turn it on again, go to Settings, Rules.',
    path: '/a/settings/rules?rule=r',
}
const KEY = { key: 'automation_disabled:r:7' }

test('the 20th failure in a row turns the rule off, and its owner is told one time', async () => {
    expect(await count({ enabled: true, failed_runs: 18 }, failed)).toEqual({
        ...none,
        changes: [{ failed_runs: 19 }],
    })
    expect(await count(LAST, failed)).toEqual({
        changes: [{ failed_runs: 20, enabled: false }],
        warnings: [['automation.rule_off', expect.any(String), { ruleId: 'r', cause: 'failed' }]],
        errors: [],
        toUsers: [[['ada'], REQUEST, KEY]],
        toAdministrators: [],
    })
    // The runs that were waiting end after it, and count no more
    expect(await count({ enabled: false, failed_runs: 20 }, failed)).toEqual(none)
})

test('a rule of the organization tells its owner, or the administrators', async () => {
    const rule = { ...LAST, scope: 'org' } as const
    expect(await count(rule, failed)).toMatchObject({
        toUsers: [[['ada'], REQUEST, KEY]],
        toAdministrators: [],
    })
    for (const owner of [
        null,
        { id: 'ada', role: 'member' },
        { id: 'ada', role: 'admin', disabled: true },
    ]) {
        expect(await count(rule, failed, owner)).toMatchObject({
            toUsers: [],
            toAdministrators: [[REQUEST, KEY]],
        })
    }
})

test('a notice that fails keeps the rule off, and the log says it', async () => {
    const { changes, errors } = await count(LAST, failed, undefined, new Error('no notice'))
    expect(changes).toEqual([{ failed_runs: 20, enabled: false }])
    expect(errors).toEqual([
        ['automation.rule_off', 'nobody was told of a rule that went off', expect.any(Object)],
    ])
    expect(JSON.stringify(errors)).not.toContain('My rule')
})

// The transaction then rolls back, and the next attempt turns the rule off and tells it
test('the end of the memory in the notice is an error of the write', async () => {
    await expect(count(LAST, failed, undefined, null)).rejects.toBeNull()
})

test('a long name keeps the text that says what to do', async () => {
    const { toUsers } = await count({ ...LAST, name: 'n'.repeat(5000) }, failed)
    const body = String(toUsers[0]?.[1].body)
    expect(body.length).toBeLessThan(1000)
    expect(body).toMatch(/^“n+…” failed 20 times .* go to Settings, Rules\.$/)
})

test('one action that succeeded sets the count to 0', async () => {
    const results = [result('error'), result('ok')]
    const { changes } = await count(LAST, results)
    expect(changes).toEqual([{ failed_runs: 0 }])
    // A rule that works makes no write of its row at each run
    expect((await count({ enabled: true, failed_runs: 0 }, results)).changes).toEqual([])
})

// Else a visitor could keep a dead rule on with values that make the engine skip a run
test.each<[string, ActionResult[]]>([
    ['a skipped action', [result('error'), result('skipped')]],
    ['only skipped actions', [result('skipped')]],
    ['an error of a value', [{ ...result('error'), ofValue: true }]],
    ['one of two errors of a value', [result('error'), { ...result('error'), ofValue: true }]],
])('a run with %s leaves the count as it is', async (_what, results) => {
    expect(await count(LAST, results)).toEqual(none)
})
