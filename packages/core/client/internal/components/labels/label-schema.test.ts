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

    it('rejects a name over 60 characters', () => {
        expect(parse({ name: 'x'.repeat(60) }).success).toBe(true)
        const result = parse({ name: 'x'.repeat(61) })
        expect(result.error?.issues[0]?.message).toBe('Name must be 60 characters or fewer')
    })

    it('rejects a color that the server refuses', () => {
        expect(parse({ color: 'x'.repeat(33) }).error?.issues[0]?.message).toBe(
            'Pick another color'
        )
    })

    it('requires a color', () => {
        expect(parse({ color: '' }).error?.issues[0]?.message).toBe('Pick a color')
    })
})
