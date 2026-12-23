import type { ConditionsAst } from '@tinycld/core/shared/internal/lib/automation/api'
import { conditionsAstSchema } from '@tinycld/core/shared/internal/lib/automation/schemas'
import { describe, expect, it } from 'vitest'

// `tsc` compares the literals with the type
describe('ConditionsAst', () => {
    it('round-trips through conditionsAstSchema.parse', () => {
        const ast: ConditionsAst = {
            match: 'all',
            groups: [
                {
                    match: 'any',
                    conditions: [{ field: 'sender_email', op: 'contains', value: '@acme.com' }],
                },
            ],
        }
        expect(conditionsAstSchema.parse(ast)).toEqual(ast)
    })

    it('accepts the builder default empty groups', () => {
        const ast: ConditionsAst = { match: 'all', groups: [] }
        expect(conditionsAstSchema.parse(ast)).toEqual(ast)
    })
})
