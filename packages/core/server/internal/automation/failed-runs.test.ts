import type { Tx } from 'ferrobase:server'
import { countFailure } from '@tinycld/core/server/internal/automation/failed-runs'
import type { ActionResult, Rule } from '@tinycld/core/server/internal/automation/runs'
import { expect, test, vi } from 'vitest'

const result = (status: ActionResult['status']): ActionResult => ({ ref: 'gadgets:stub', status })

async function count(rule: { enabled: boolean; failed_runs: number }, results: ActionResult[]) {
    const update = vi.fn()
    const warn = vi.fn()
    await countFailure({ update } as unknown as Tx, { id: 'r', ...rule } as Rule, results, {
        log: { warn },
    } as unknown as Parameters<typeof countFailure>[3])
    return { changes: update.mock.calls.map(([, , set]) => set), warnings: warn.mock.calls }
}

test('the 20th failure in a row turns the rule off, and its owner is told one time', async () => {
    const rule = { enabled: true, failed_runs: 18 }
    const failed = [result('error'), result('error')]
    expect(await count(rule, failed)).toEqual({ changes: [{ failed_runs: 19 }], warnings: [] })
    expect(await count({ ...rule, failed_runs: 19 }, failed)).toEqual({
        changes: [{ failed_runs: 20, enabled: false }],
        warnings: [['automation.rule_off', expect.any(String), { ruleId: 'r' }]],
    })
    // The runs that were waiting end after it, and count no more
    const none = { changes: [], warnings: [] }
    expect(await count({ enabled: false, failed_runs: 20 }, failed)).toEqual(none)
})

test.each<ActionResult['status']>([
    'ok',
    'skipped',
])('one action with %s sets the count to 0', async status => {
    const results = [result('error'), result(status)]
    const { changes } = await count({ enabled: true, failed_runs: 19 }, results)
    expect(changes).toEqual([{ failed_runs: 0 }])
    // A rule that works makes no write of its row at each run
    expect((await count({ enabled: true, failed_runs: 0 }, results)).changes).toEqual([])
})
