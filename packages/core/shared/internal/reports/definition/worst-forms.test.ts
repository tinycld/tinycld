import { worstForms } from '@tinycld/core/shared/internal/reports/testing/worst-forms'
import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'
import { expect, test } from 'vitest'
import { loadSpec } from './load'

test.each(worstForms().map(form => [form.name, form] as const))('%s', (_, { spec, refusal }) => {
    const loaded = loadSpec(spec, zooSources)
    const problems = 'refusal' in loaded ? loaded.refusal.problems : {}
    if (refusal === '') return expect(problems).toEqual({})
    const messages = Object.values(problems).map(({ message }) => message)
    expect(messages.join('\n')).toContain(refusal)
})
