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
    // Not false: a visitor would then read that the link is gone, and it is not
    test('throws its error on, and the log names the area and no person', async () => {
        const failure = new Error('the database is busy')
        const warn = vi.fn()
        const get = async () => {
            throw failure
        }
        const read = shareOwnerCanHold({ db: { get }, log: { warn } }, 'user-1', 'widgets.share')
        await expect(read).rejects.toBe(failure)
        expect(warn.mock.calls).toEqual([
            ['widgets.share', 'share_owner_unreadable', { error: 'Error: the database is busy' }],
        ])
    })

    test('the end of the memory goes on, with no line in the log', async () => {
        const warn = vi.fn()
        const get = async () => {
            throw null
        }
        const read = shareOwnerCanHold({ db: { get }, log: { warn } }, 'user-1', 'widgets.share')
        await expect(read).rejects.toBeNull()
        expect(warn).not.toHaveBeenCalled()
    })
})
