import {
    anonMount,
    guestMount,
    type ShareMountSession,
} from '@tinycld/core/shared/lib/editor/share-mount'
import { describe, expect, test } from 'vitest'

const session: ShareMountSession = {
    sessionToken: 'token-1',
    visitorId: 'visitor-1',
    displayName: 'Anon Panther',
    role: 'viewer',
    target: 'document-1',
    name: 'Q1 Report',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

const guest = { id: 'u1', name: 'Guest', role: 'commentor' } as const

const none = { canEdit: false, canComment: false, canUseFileActions: false, canMention: false }

const documentFields = {
    itemId: 'document-1',
    itemName: 'Q1 Report',
    itemFile: '',
    mimeType: session.mimeType,
}

// The role comes from a row of a package, so at run time it can be a text that the type does not have
const wrongRoles = ['owner', 'constructor', ''] as unknown as ShareMountSession['role'][]

describe('a role that is none of the three', () => {
    test.each(wrongRoles)('"%s" reads only, for each visitor', role => {
        const mounts = [anonMount({ ...session, role }), guestMount(session, { ...guest, role })]
        for (const mount of mounts) {
            expect(mount.role).toBe('viewer')
            expect(mount.capabilities).toEqual(none)
        }
    })
})

test('each mount has its own capabilities', () => {
    guestMount(session, guest).capabilities.canEdit = true
    anonMount(session).capabilities.canEdit = true
    expect(guestMount(session, guest).capabilities.canEdit).toBe(false)
    expect(anonMount(session).capabilities.canEdit).toBe(false)
})

describe('anonMount', () => {
    test('a visitor with no account only reads, also with an editor link', () => {
        expect(anonMount({ ...session, role: 'editor' }).capabilities).toEqual(none)
    })

    test.each(['viewer', 'commentor', 'editor'] as const)('keeps the role %s', role => {
        const mount = anonMount({ ...session, role })
        expect(mount.role).toBe(role)
        expect(mount.capabilities).toEqual(none)
    })

    test('takes the document and the session token from the session', () => {
        const mount = anonMount(session)
        expect(mount).toMatchObject(documentFields)
        expect(mount.realtimeCredential).toEqual({ kind: 'shareSession', token: 'token-1' })
    })

    test('has the name of the session and no user id', () => {
        const { identity } = anonMount(session)
        expect(identity.kind).toBe('anon')
        expect(identity.displayName).toBe('Anon Panther')
        expect(identity.userId).toBeUndefined()
    })

    test('has one color for each visitor', () => {
        const color = anonMount(session).identity.color
        expect(anonMount({ ...session, sessionToken: 'token-2' }).identity.color).toBe(color)
        expect(anonMount({ ...session, visitorId: 'visitor-2' }).identity.color).not.toBe(color)
    })
})

describe('guestMount', () => {
    test.each([
        ['viewer', none],
        ['commentor', { ...none, canComment: true }],
        ['editor', { ...none, canEdit: true, canComment: true }],
    ] as const)('a guest with the role %s never mentions and never uses files', (role, expected) => {
        const mount = guestMount(session, { id: 'u1', name: 'Guest', role })
        expect(mount.role).toBe(role)
        expect(mount.capabilities).toEqual(expected)
        expect(mount.realtimeCredential).toEqual({ kind: 'auth' })
    })

    test('takes the document from the session and the person from the account', () => {
        const mount = guestMount(session, guest)
        expect(mount).toMatchObject(documentFields)
        expect(mount.identity).toMatchObject({ kind: 'guest', userId: 'u1', displayName: 'Guest' })
    })

    test('has one color for each user', () => {
        const color = guestMount(session, guest).identity.color
        const otherVisit = { ...session, visitorId: 'visitor-2' }
        expect(guestMount(otherVisit, guest).identity.color).toBe(color)
        expect(guestMount(session, { ...guest, id: 'u2' }).identity.color).not.toBe(color)
    })
})
