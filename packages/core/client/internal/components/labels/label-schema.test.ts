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

    // The server test with the same texts is in `client-bounds.test.ts`
    it('counts an emoji as two, as the server does', () => {
        expect(parse({ name: '😀'.repeat(30), color: '😀'.repeat(16) }).success).toBe(true)
        const { error } = parse({ name: '😀'.repeat(40), color: '😀'.repeat(17) })
        expect(error?.issues.map(({ message }) => message)).toEqual([
            'Name must be 60 characters or fewer',
            'Pick another color',
        ])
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
