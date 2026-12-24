// What a person can change between two steps of the job. `rule-size.test.ts` has the job with a real server.

import type { Db } from 'ferrobase:server'
import { fakeRuleReads } from '@tinycld/core/server/internal/automation/fake-rule-reads'
import { RULE_COST } from '@tinycld/core/server/internal/automation/limits'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { TOO_LARGE_ATTEMPTS, turnOff } from '@tinycld/core/server/internal/automation/too-large'
import { expect, test, vi } from 'vitest'

test.each([
    ['makes it smaller', { size: 1_000 }, 1],
    ['turns it off', { enabled: false }, 1],
    ['makes it smaller before the last attempt writes', { size: 1_000 }, TOO_LARGE_ATTEMPTS],
])('nothing happens to the rule when its owner %s', async (_what, change, attempt) => {
    const rule = {
        id: 'r',
        name: 'a rule',
        scope: 'org',
        owner: 'ada',
        enabled: true,
        position: 0,
        size: RULE_COST + 1,
    }
    const write = vi.fn(async () => ({ id: 'run' }))
    const tx = { ...fakeRuleReads(() => [rule]), update: write, create: write }
    const transaction = async (run: (handle: typeof tx) => unknown) => {
        Object.assign(rule, change)
        return run(tx)
    }
    const removeMark = vi.fn()
    const notify = { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() }
    const server = { kv: { delete: removeMark }, log: { error: vi.fn(), warn: vi.fn() }, notify }
    // An attempt after the first one asks first for the answer of the others
    const answers = { ...tx, transaction: vi.fn(transaction) }
    if (attempt > 1) answers.transaction.mockImplementationOnce(async run => run(tx))
    await turnOff(
        { ruleId: 'r' },
        attempt,
        answers as unknown as Db,
        server as unknown as EngineServer
    )
    expect(write).not.toHaveBeenCalled()
    expect(notify.notifyUsers).not.toHaveBeenCalled()
    expect(rule).toMatchObject({ enabled: true, ...change })
    // So that a job comes when it is too large again
    expect(removeMark).toHaveBeenCalledWith('automation.too-large:r')
})
