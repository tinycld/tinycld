import {
    canComment,
    canEdit,
    newShareToken,
    resolveShareLink,
    type ShareLink,
    type ShareLinkKey,
    type ShareRole,
    shareRoleAtMost,
} from '@tinycld/core/server/sharing/link'
import type { EditorRole } from '@tinycld/core/shared/lib/editor/editor-mount-types'
import { describe, expect, expectTypeOf, test, vi } from 'vitest'

const token = `${'aB3'.repeat(21)}z`
const link: ShareLink = {
    id: 'link-1',
    token,
    role: 'editor',
    isActive: true,
    expiresAt: null,
    target: 'record-1',
    ownerCanHold: async () => true,
}
const find = (change: Partial<ShareLink>) => async () => ({ ...link, ...change })
const findNothing = async () => null

const gone = { reason: 'link_gone' }
const notFound = { reason: 'link_not_found' }

test('the roles are those of the editor', () => {
    expectTypeOf<ShareRole>().toEqualTypeOf<EditorRole>()
})

describe('`shareRoleAtMost`', () => {
    test.each([
        ['viewer', 'viewer', true],
        ['viewer', 'commentor', true],
        ['viewer', 'editor', true],
        ['commentor', 'viewer', false],
        ['commentor', 'editor', true],
        ['editor', 'viewer', false],
        ['editor', 'commentor', false],
        ['editor', 'editor', true],
    ])('%s below the limit %s: %s', (role, limit, expected) => {
        expect(shareRoleAtMost(role, limit)).toBe(expected)
    })

    test.each([
        'owner',
        '',
        'Viewer',
        'constructor',
        '__proto__',
    ])('the unknown role "%s" is never at most, and permits nothing as a limit', unknown => {
        expect(shareRoleAtMost(unknown, 'editor')).toBe(false)
        expect(shareRoleAtMost('viewer', unknown)).toBe(false)
        expect(shareRoleAtMost(unknown, unknown)).toBe(false)
    })
})

test('each role can comment, and only an editor can edit', () => {
    const roles: ShareRole[] = ['viewer', 'commentor', 'editor']
    expect(roles.map(canComment)).toEqual([true, true, true])
    expect(roles.map(canEdit)).toEqual([false, false, true])
})

test('an unknown role of a row can do nothing', () => {
    const owner = 'owner' as ShareRole
    expect([canComment(owner), canEdit(owner)]).toEqual([false, false])
})

test('a new token has 64 letters and digits, and is new each time', () => {
    const tokens = Array.from({ length: 200 }, newShareToken)
    for (const text of tokens) expect(text).toMatch(/^[A-Za-z0-9]{64}$/)
    expect(new Set(tokens).size).toBe(tokens.length)
    // 12,800 characters: one of the 62 that never comes is an error of the code, not chance
    expect(new Set(tokens.join('')).size).toBe(62)
})

describe('`resolveShareLink`', () => {
    test('looks for the token one time, and gives a link with no end', async () => {
        const keys: ShareLinkKey[] = []
        const lookup = async (key: ShareLinkKey) => {
            keys.push(key)
            return link
        }
        await expect(resolveShareLink(token, lookup)).resolves.toEqual(link)
        expect(keys).toEqual([{ token }])
    })

    test('a link ends at the instant `expiresAt`', async () => {
        const at = Date.UTC(2027, 0, 1)
        const expiring = find({ expiresAt: at })
        await expect(resolveShareLink(token, expiring, at - 1)).resolves.toMatchObject({ token })
        await expect(resolveShareLink(token, expiring, at)).rejects.toMatchObject(gone)
        await expect(resolveShareLink(token, expiring, at + 1)).rejects.toMatchObject(gone)
    })

    test('uses the present time when it gets none', async () => {
        const minute = 60_000
        const ended = find({ expiresAt: Date.now() - minute })
        const open = find({ expiresAt: Date.now() + 60 * minute })
        await expect(resolveShareLink(token, ended)).rejects.toMatchObject(gone)
        await expect(resolveShareLink(token, open)).resolves.toMatchObject({ token })
    })

    // A wrong mapping of a package must not open a link that has an end
    test.each([Number.NaN, undefined])('an end of %s is no open link', async expiresAt => {
        const wrong = find({ expiresAt: expiresAt as number })
        await expect(resolveShareLink(token, wrong)).rejects.toMatchObject(gone)
    })

    test('a revoked link is gone', async () => {
        await expect(resolveShareLink(token, find({ isActive: false }))).rejects.toMatchObject(gone)
    })

    // Such as the text or the number of a column that the package did not convert
    test.each(['false', 1, {}])('a link whose `isActive` is %j is gone', async isActive => {
        const wrong = find({ isActive: isActive as boolean })
        await expect(resolveShareLink(token, wrong)).rejects.toMatchObject(gone)
    })

    test('a link whose owner cannot hold it is gone', async () => {
        const wrong = find({ ownerCanHold: async () => false })
        await expect(resolveShareLink(token, wrong)).rejects.toMatchObject(gone)
    })

    test.each([
        { isActive: false },
        { expiresAt: 1 },
    ])('a link that is closed already costs no read of its owner: %j', async change => {
        const ownerCanHold = vi.fn(async () => true)
        const closed = find({ ...change, ownerCanHold })
        await expect(resolveShareLink(token, closed)).rejects.toMatchObject(gone)
        expect(ownerCanHold).not.toHaveBeenCalled()
    })

    test('a token with no link is not found', async () => {
        await expect(resolveShareLink(token, findNothing)).rejects.toMatchObject(notFound)
    })

    test('a row with another token is not found', async () => {
        const other = find({ token: token.toLowerCase() })
        await expect(resolveShareLink(token, other)).rejects.toMatchObject(notFound)
    })

    test.each([
        'short',
        '',
        `${token}a`,
        `${token}\n`,
        token.replace('z', '%'),
        token.replace('z', 'é'),
    ])('a text that cannot be a token is not looked for: %j', async text => {
        const neverCalled = () => Promise.reject(new Error('the lookup ran'))
        await expect(resolveShareLink(text, neverCalled)).rejects.toMatchObject(notFound)
    })

    test('no error has the token', async () => {
        for (const lookup of [findNothing, find({ isActive: false }), find({ expiresAt: 1 })]) {
            const error: unknown = await resolveShareLink(token, lookup).catch(reason => reason)
            expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain(token)
        }
    })
})
