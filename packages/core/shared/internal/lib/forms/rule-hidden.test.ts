import { runRuleModel } from '@tinycld/core/shared/internal/lib/forms/fixtures/rule-model'
import { expect, it } from 'vitest'

it('random forms: the page and the server agree on each verdict, number and stored value', async () => {
    const { acts, round, faults, keptBack } = await runRuleModel(1, 200)
    expect(faults).toEqual([])
    // Only rules that go round can leave a field empty whose text the page keeps
    expect(keptBack.straight).toEqual([])
    // The forms must do something: many acts, and rules that go round in some of them
    expect(acts).toBeGreaterThan(800)
    expect(round).toBeGreaterThan(20)
    expect(round).toBeLessThan(180)
})
