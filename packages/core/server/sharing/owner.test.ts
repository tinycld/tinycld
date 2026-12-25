import { shareOwnerCanHold } from '@tinycld/core/server/sharing/owner'
import { describe, expect, test, vi } from 'vitest'

// `recipe.test.ts` runs the states of a user on a server. Here are the reads that a server cannot give.

const member = { role: 'member', disabled: false, deleted: false }

async function canHold(get: () => Promise<object | null>, owner: string | null = 'user-1') {
    const warn = vi.fn()
    const answer = await shareOwnerCanHold({ db: { get }, log: { warn } }, owner, 'widgets.share')
    return { answer, warnings: warn.mock.calls }
}

test.each(['owner', 'admin', 'member'])('a user with the role "%s" can hold a link', async role => {
    expect(await canHold(async () => ({ ...member, role }))).toEqual({
        answer: true,
        warnings: [],
    })
})

test.each([
    ['a guest', { ...member, role: 'guest' }],
    ['disabled', { ...member, disabled: true }],
    ['deleted', { ...member, deleted: true }],
    ['of a role that is not known', { ...member, role: 'auditor' }],
    ['with no role', { disabled: false, deleted: false }],
    ['whose state the reader cannot see', { role: 'member' }],
    ['not there', null],
])('a user who is %s holds no link', async (_case, row) => {
    expect((await canHold(async () => row)).answer).toBe(false)
})

test('a link with no owner costs no read', async () => {
    const get = vi.fn(async () => member)
    expect((await canHold(get, null)).answer).toBe(false)
    expect(get).not.toHaveBeenCalled()
})

describe('a read that fails', () => {
    test('holds no link, and the log names the area and no person', async () => {
        const fail = async () => {
            throw new Error('the database is busy')
        }
        expect(await canHold(fail)).toEqual({
            answer: false,
            warnings: [
                [
                    'widgets.share',
                    'share_owner_unreadable',
                    { error: 'Error: the database is busy' },
                ],
            ],
        })
    })

    test('the end of the memory goes on', async () => {
        const end = async () => {
            throw null
        }
        await expect(canHold(end)).rejects.toBeNull()
    })
})
