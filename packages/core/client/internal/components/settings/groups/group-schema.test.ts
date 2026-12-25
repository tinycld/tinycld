import { groupSchema } from '@tinycld/core/client/internal/components/settings/groups/group-schema'
import { describe, expect, it } from 'vitest'

const parse = (name: string, description = '') => groupSchema.safeParse({ name, description })

describe('groupSchema', () => {
    it('trims what it saves', () => {
        expect(parse(' Crew ', ' Field team ').data).toEqual({
            name: 'Crew',
            description: 'Field team',
        })
    })

    it('rejects a name with only spaces', () => {
        expect(parse('   ').error?.issues[0]?.message).toBe('Name is required')
    })

    // As the trigger `user_groups_name_check_insert` of Ferrobase, which counts characters
    it('takes 100 characters, also of emoji, and no more', () => {
        expect(parse('😀'.repeat(100)).success).toBe(true)
        const { error } = parse('x'.repeat(101))
        expect(error?.issues[0]?.message).toBe('Name must be 100 characters or fewer')
    })

    // `org-group-bounds.test.ts` has the same limit for the server
    it('takes a description of 500 characters, and no more', () => {
        expect(parse('Crew', 'x'.repeat(500)).success).toBe(true)
        const { error } = parse('Crew', 'x'.repeat(501))
        expect(error?.issues[0]?.message).toBe('Description must be 500 characters or fewer')
        // An emoji counts as one, as on the server
        const emoji = '😀'.repeat(499)
        expect(parse('Crew', `${emoji}xx`).success).toBe(false)
        expect(parse('Crew', `${emoji}x`).success).toBe(true)
    })
})
