import { describe, expect, it } from 'vitest'
import { canChangeShare, reportAccess, rolesByReport, type ShareRole } from './access'

type Case = {
    name: string
    owner: string
    published: boolean
    shippedKey: string
    isBroken?: boolean
    roles: ShareRole[]
    isAdmin: boolean
    want: { canEdit: boolean; canShare: boolean; canPublish: boolean; canDelete: boolean }
}

// The who-sees-what table of the sharing contracts, as the hub and view use it.
const CASES: Case[] = [
    {
        name: 'owner',
        owner: 'me',
        published: false,
        shippedKey: '',
        roles: [],
        isAdmin: false,
        want: { canEdit: true, canShare: true, canPublish: false, canDelete: true },
    },
    {
        name: 'owner who is an admin',
        owner: 'me',
        published: true,
        shippedKey: '',
        roles: [],
        isAdmin: true,
        want: { canEdit: true, canShare: true, canPublish: true, canDelete: true },
    },
    {
        name: 'editor',
        owner: 'ann',
        published: false,
        shippedKey: '',
        roles: ['editor'],
        isAdmin: false,
        want: { canEdit: true, canShare: true, canPublish: false, canDelete: false },
    },
    {
        name: 'editor through a group and a viewer share',
        owner: 'ann',
        published: false,
        shippedKey: '',
        roles: ['viewer', 'editor'],
        isAdmin: false,
        want: { canEdit: true, canShare: true, canPublish: false, canDelete: false },
    },
    {
        name: 'viewer',
        owner: 'ann',
        published: false,
        shippedKey: '',
        roles: ['viewer'],
        isAdmin: false,
        want: { canEdit: false, canShare: false, canPublish: false, canDelete: false },
    },
    {
        name: 'admin with no share on a published report',
        owner: 'ann',
        published: true,
        shippedKey: '',
        roles: [],
        isAdmin: true,
        want: { canEdit: true, canShare: false, canPublish: true, canDelete: true },
    },
    {
        name: 'admin viewer of a draft',
        owner: 'ann',
        published: false,
        shippedKey: '',
        roles: ['viewer'],
        isAdmin: true,
        want: { canEdit: false, canShare: false, canPublish: false, canDelete: false },
    },
    {
        name: 'admin with no share on a shipped report',
        owner: 'ann',
        published: true,
        shippedKey: 'zoo.feed_costs',
        roles: [],
        isAdmin: true,
        want: { canEdit: true, canShare: false, canPublish: true, canDelete: false },
    },
    {
        name: 'admin editor of a published report',
        owner: 'ann',
        published: true,
        shippedKey: '',
        roles: ['editor'],
        isAdmin: true,
        want: { canEdit: true, canShare: true, canPublish: true, canDelete: true },
    },
    {
        name: 'member on a published report',
        owner: 'ann',
        published: true,
        shippedKey: '',
        roles: [],
        isAdmin: false,
        want: { canEdit: false, canShare: false, canPublish: false, canDelete: false },
    },
    {
        name: 'owner of a shipped report',
        owner: 'me',
        published: true,
        shippedKey: 'zoo.feed_costs',
        roles: [],
        isAdmin: true,
        want: { canEdit: true, canShare: true, canPublish: true, canDelete: false },
    },
    // Such as after its package is gone. No server makes it again
    {
        name: 'owner of a broken shipped report',
        owner: 'me',
        published: true,
        shippedKey: 'zoo.feed_costs',
        isBroken: true,
        roles: [],
        isAdmin: true,
        want: { canEdit: true, canShare: true, canPublish: true, canDelete: true },
    },
    {
        name: 'member on a broken shipped report',
        owner: 'ann',
        published: true,
        shippedKey: 'zoo.feed_costs',
        isBroken: true,
        roles: [],
        isAdmin: false,
        want: { canEdit: false, canShare: false, canPublish: false, canDelete: false },
    },
]

describe('reportAccess', () => {
    for (const c of CASES) {
        it(c.name, () => {
            const access = reportAccess({
                owner: c.owner,
                published: c.published,
                shippedKey: c.shippedKey,
                isBroken: c.isBroken ?? false,
                userId: 'me',
                roles: c.roles,
                isAdmin: c.isAdmin,
                isGuest: false,
            })
            expect({
                canEdit: access.canEdit,
                canShare: access.canShare,
                canPublish: access.canPublish,
                canDelete: access.canDelete,
            }).toEqual(c.want)
            // Only an admin with no share, on the published report of another person
            const isManagedOnly = c.isAdmin && c.published && c.owner !== 'me'
            expect(access.losesOnUnpublish).toBe(isManagedOnly && c.roles.length === 0)
            expect(access.isOwner).toBe(c.owner === 'me')
            expect(access.isShipped).toBe(c.shippedKey !== '')
        })
    }
})

// A guest reads a shipped report to run it. A copy would be a saved report of the guest
describe('canCopy', () => {
    const access = (shippedKey: string | null, isGuest: boolean) =>
        reportAccess({
            owner: 'ann',
            published: true,
            shippedKey,
            isBroken: false,
            userId: 'me',
            roles: [],
            isAdmin: false,
            isGuest,
        })

    it('is off for a guest on a shipped report only', () => {
        expect(access('zoo.feed_costs', true).canCopy).toBe(false)
        expect(access('zoo.feed_costs', false).canCopy).toBe(true)
        expect(access(null, true).canCopy).toBe(true)
    })
})

// The server leaves out the changed share when it asks whether the writer is an editor
describe('canChangeShare', () => {
    const share = (id: string, target: string, role: ShareRole) => ({
        id,
        user: target.startsWith('g') ? null : target,
        group_id: target.startsWith('g') ? target : null,
        role,
    })
    const mine = share('s1', 'me', 'editor')
    const theirs = share('s2', 'ann', 'editor')
    const myGroup = share('s3', 'g1', 'editor')
    const otherGroup = share('s4', 'g2', 'editor')
    const viewerGroup = share('s5', 'g3', 'viewer')
    const can = (
        id: string,
        shares: ReturnType<typeof share>[],
        groups: string[] | null,
        isOwner = false
    ) =>
        canChangeShare(id, {
            isOwner,
            userId: 'me',
            shares,
            groupIds: groups === null ? null : new Set(groups),
        })

    it('lets the owner change each share', () => {
        expect(can('s2', [theirs], [], true)).toBe(true)
    })

    it('keeps an editor from the one share that makes them an editor', () => {
        expect(can('s1', [mine, theirs], [])).toBe(false)
        expect(can('s2', [mine, theirs], [])).toBe(true)
        expect(can('s3', [myGroup, theirs], ['g1'])).toBe(false)
    })

    it('allows each share of an editor who is one twice', () => {
        expect(can('s1', [mine, myGroup], ['g1'])).toBe(true)
        expect(can('s3', [mine, myGroup], ['g1'])).toBe(true)
    })

    it('counts no group that the editor is not in', () => {
        expect(can('s1', [mine, otherGroup], ['g1'])).toBe(false)
        expect(can('s4', [myGroup, otherGroup], ['g1'])).toBe(true)
    })

    it('takes each group editor share as maybe the only one of the editor until the groups load', () => {
        expect(can('s3', [myGroup, otherGroup], null)).toBe(false)
        expect(can('s2', [myGroup, theirs], null)).toBe(true)
        expect(can('s5', [myGroup, viewerGroup], null)).toBe(true)
        expect(can('s3', [mine, myGroup], null)).toBe(true)
    })
})

describe('rolesByReport', () => {
    it('groups a reader’s direct and derived shares by report', () => {
        const roles = rolesByReport([
            { report: 'r1', role: 'viewer' },
            { report: 'r1', role: 'editor' },
            { report: 'r2', role: 'viewer' },
        ])
        expect(roles.get('r1')).toEqual(['viewer', 'editor'])
        expect(roles.get('r2')).toEqual(['viewer'])
        expect(roles.get('r3')).toBeUndefined()
    })
})
