import type { ReadDb } from 'ferrobase:server'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'
import { expect, test } from 'vitest'

const read = (rows: { name: string; value: unknown }[]) =>
    readClassifierSettings({ find: async () => rows } as unknown as ReadDb)

const DEFAULTS = { budgetUsd: 5, fullThreshold: 0.7, autoActionThreshold: 0.9 }

test('a setting that is not there has its default', async () => {
    expect(await read([])).toEqual(DEFAULTS)
})

// The server refuses to save one: `settings-guard.ts`
test('a stored value that is wrong gives the default, and not the nearest limit', async () => {
    const wrong = [
        { name: 'classifier.monthly_budget_usd', value: -1 },
        { name: 'classifier.auto_action_threshold', value: 0.2 },
        { name: 'classifier.full_evidence_threshold', value: '0.1' },
    ]
    expect(await read(wrong)).toEqual(DEFAULTS)
})
