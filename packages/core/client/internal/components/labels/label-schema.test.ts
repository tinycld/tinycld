import { labelSchema } from '@tinycld/core/client/internal/components/labels/label-schema'
import { describe, expect, it } from 'vitest'

const parse = (values: { name?: string; color?: string }) =>
    labelSchema.safeParse({ name: 'Urgent', color: '#4A86E8', isShared: false, ...values })

describe('labelSchema', () => {
    it('trims the name it saves', () => {
        expect(parse({ name: '  Urgent ' }).data).toEqual({
            name: 'Urgent',
            color: '#4A86E8',
            isShared: false,
        })
    })

    it('rejects a whitespace-only name', () => {
        expect(parse({ name: '   ' }).error?.issues[0]?.message).toBe('Name is required')
    })

    it('rejects a name over 50 characters', () => {
        const result = parse({ name: 'x'.repeat(51) })
        expect(result.error?.issues[0]?.message).toBe('Name must be 50 characters or fewer')
    })

    it('requires a color', () => {
        expect(parse({ color: '' }).error?.issues[0]?.message).toBe('Pick a color')
    })
})
