import { newId, type Row } from '@ferrobase/client'
import {
    type Client,
    denied,
    insert,
    type Role,
    remove,
    rows,
    type SignedInClient,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    connectAs,
    startCoreServer,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>

/** The owner of the drafts, a member. */
let author: SignedInClient
/** The owner of the published reports, an admin. */
let publisher: SignedInClient
// Users with no share and no report
let boss: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient
// Users that each report of `makeReport` is shared with
let viewer: SignedInClient
let editor: SignedInClient
let adminEditor: SignedInClient

beforeAll(async () => {
    // The seed has a shipped report, which no client can make
    server = await startCoreServer('test-reports')
    clients = testClients(server)
    const signIn = (role: Role) => clients.signIn(role)
    ;[author, publisher, boss, admin, member, guest, viewer, editor, adminEditor] =
        await Promise.all([
            signIn('member'),
            signIn('admin'),
            signIn('owner'),
            signIn('admin'),
            signIn('member'),
            signIn('guest'),
            signIn('member'),
            signIn('member'),
            signIn('admin'),
        ])
    // G105: the hooks of the new users end before the calls of the tests
    await server.hooks.settled()
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const REPORTS = 'core/reports'
const SHARES = 'core/report_shares'

const report = (owner: Client, values: Row = {}) => ({
    id: newId(),
    owner: owner.id,
    title: 'Sales',
    spec: { source: 'widgets.orders' },
    updated: Date.now(),
    ...values,
})

type Target = { user: string } | { group_id: string }
type ShareRole = 'viewer' | 'editor'

const shareRow = (reportId: string, target: Target, role: ShareRole) => ({
    id: newId(),
    report: reportId,
    role,
    ...target,
})

const share = (by: Client, reportId: string, target: Target, role: ShareRole) =>
    insert(by, SHARES, shareRow(reportId, target, role))

/** A report of `author`, or a published one of `publisher`, with a share for `viewer` and for both editors. */
async function makeReport({ published = false } = {}) {
    const owner = published ? publisher : author
    const { id } = await insert(owner, REPORTS, report(owner, { published }))
    const viewerShare = await share(owner, id, { user: viewer.id }, 'viewer')
    const editorShare = await share(owner, id, { user: editor.id }, 'editor')
    const adminShare = await share(owner, id, { user: adminEditor.id }, 'editor')
    return { id, owner, viewerShare, editorShare, adminShare }
}

async function makeGroup(...members: Client[]) {
    const group = await insert(boss, 'user_groups', { id: newId(), name: `Group ${newId()}` })
    const memberships: Row[] = []
    for (const { id } of members) {
        const row = { id: newId(), group_id: group.id, user: id }
        memberships.push(await insert(boss, 'group_members', row))
    }
    return { id: group.id, memberships }
}

const ids = async (client: Client, address: string) =>
    (await rows(client, address)).map(row => row.id)

const reads = async (client: Client, id: string) => (await ids(client, REPORTS)).includes(id)

const titleOf = async (client: Client, id: string) =>
    (await rows(client, REPORTS)).find(row => row.id === id)?.title

const sharesOf = async (client: Client, reportId: string) =>
    (await rows(client, SHARES)).filter(row => row.report === reportId).map(row => row.id)

const rename = (client: Client, id: string) => update(client, REPORTS, id, { title: 'Changed' })

describe('read an unpublished report', () => {
    test('the owner and each share read it, no other user does', async () => {
        const { id } = await makeReport()
        for (const client of [author, viewer, editor]) expect(await reads(client, id)).toBe(true)
        for (const client of [boss, admin, member, guest]) {
            expect(await reads(client, id)).toBe(false)
        }
    })
})

describe('read a published report', () => {
    test('the owner, each role but guest and each share read it, a guest does not', async () => {
        const { id } = await makeReport({ published: true })
        for (const client of [publisher, boss, admin, member, viewer, editor]) {
            expect(await reads(client, id)).toBe(true)
        }
        expect(await reads(guest, id)).toBe(false)
    })

    test('a guest with a share reads it', async () => {
        const { id, owner } = await makeReport({ published: true })
        await share(owner, id, { user: guest.id }, 'viewer')
        expect(await reads(guest, id)).toBe(true)
    })
})

describe('update the definition', () => {
    test('the owner and an editor share change it', async () => {
        const { id } = await makeReport()
        for (const client of [author, editor]) {
            const title = `Of ${client.id}`
            await update(client, REPORTS, id, { title, spec: { source: 'widgets.lines' } })
            expect(await titleOf(author, id)).toBe(title)
        }
    })

    test('a viewer share does not change it', async () => {
        const { id } = await makeReport()
        await expect(rename(viewer, id)).rejects.toMatchObject(denied)
    })

    test('a user with no share does not change a draft: the report is not there', async () => {
        const { id } = await makeReport()
        for (const client of [boss, admin, member, guest]) {
            await expect(rename(client, id)).rejects.toMatchObject(unseen)
        }
    })

    test('a member and a guest with no share do not change a published report', async () => {
        const { id } = await makeReport({ published: true })
        await expect(rename(member, id)).rejects.toMatchObject(denied)
        await expect(rename(guest, id)).rejects.toMatchObject(unseen)
    })
})

describe('a manager and the report of another person', () => {
    type Kind = 'guest' | 'member' | 'removed person'
    const KINDS: Kind[] = ['guest', 'member', 'removed person']
    const managers = () => [boss, admin]

    const publish = (client: Client, id: string, published: boolean) =>
        update(client, REPORTS, id, { published })

    /** A published report of a person of `kind`, with no share. */
    async function publishedOf(kind: Kind) {
        const owner = await clients.signIn(kind === 'guest' ? 'guest' : 'member')
        await server.hooks.settled()
        const { id } = await insert(owner, REPORTS, report(owner))
        const { id: shareId } = await share(owner, id, { user: adminEditor.id }, 'editor')
        if (kind === 'removed person') {
            // The share keeps the draft. An admin with that share can publish it later
            const answer = await boss.fetch(`/api/auth/admin/users/${owner.id}`, {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            })
            expect(answer.status).toBe(200)
        }
        await publish(adminEditor, id, true)
        await remove(adminEditor, SHARES, shareId)
        return { id, ownerId: owner.id }
    }

    test.each(KINDS)('an owner or an admin changes and unpublishes one of a %s', async kind => {
        for (const manager of managers()) {
            const { id } = await publishedOf(kind)
            await rename(manager, id)
            expect(await titleOf(manager, id)).toBe('Changed')
            await publish(manager, id, false)
            // It is a draft now, and the manager has no right on it
            expect(await reads(manager, id)).toBe(false)
            await expect(rename(manager, id)).rejects.toMatchObject(unseen)
            await expect(publish(manager, id, true)).rejects.toMatchObject(unseen)
            await expect(remove(manager, REPORTS, id)).rejects.toMatchObject(unseen)
        }
    })

    test.each(KINDS)('an owner or an admin deletes one of a %s', async kind => {
        for (const manager of managers()) {
            const { id } = await publishedOf(kind)
            await remove(manager, REPORTS, id)
            expect(await reads(manager, id)).toBe(false)
        }
    })

    test.each(KINDS)('a member and a guest do nothing with one of a %s', async kind => {
        const { id } = await publishedOf(kind)
        for (const [client, refusal] of [
            [member, denied],
            [guest, unseen],
        ] as const) {
            await expect(rename(client, id)).rejects.toMatchObject(refusal)
            await expect(publish(client, id, false)).rejects.toMatchObject(refusal)
            await expect(remove(client, REPORTS, id)).rejects.toMatchObject(refusal)
        }
        expect(await titleOf(boss, id)).toBe('Sales')
    })

    test('a manager does not get the owner or the shares of a published report', async () => {
        const { id, viewerShare } = await makeReport({ published: true })
        for (const manager of managers()) {
            await expect(update(manager, REPORTS, id, { owner: manager.id })).rejects.toMatchObject(
                denied
            )
            expect(await sharesOf(manager, id)).toEqual([])
            await expect(share(manager, id, { user: member.id }, 'viewer')).rejects.toMatchObject(
                denied
            )
            await expect(remove(manager, SHARES, viewerShare.id)).rejects.toMatchObject(unseen)
        }
    })

    test('a manager with a viewer share gets no right on a draft', async () => {
        const { id } = await makeReport()
        await share(author, id, { user: admin.id }, 'viewer')
        await expect(rename(admin, id)).rejects.toMatchObject(denied)
        await expect(publish(admin, id, true)).rejects.toMatchObject(denied)
        await expect(remove(admin, REPORTS, id)).rejects.toMatchObject(denied)
    })

    test('a manager changes and unpublishes a shipped report, and does not delete it', async () => {
        const { token } = await server.signInAs('user@tinycld.org')
        const connection = await connectAs(server, { token })
        onTestFinished(() => connection.close())
        const found = await rows(admin, REPORTS)
        const id = String(found.find(row => row.shipped_key === 'widgets.orders')?.id)
        const title = String(await titleOf(admin, id))
        // The next tests read it
        onTestFinished(async () => {
            await connection.write([
                { op: 'update', collection: REPORTS, id, set: { title, published: true } },
            ])
        })
        await expect(remove(admin, REPORTS, id)).rejects.toMatchObject(denied)
        await rename(admin, id)
        await publish(admin, id, false)
        await expect(rename(admin, id)).rejects.toMatchObject(unseen)
    })
})

describe('publish', () => {
    const publish = (client: Client, id: string, published: boolean) =>
        update(client, REPORTS, id, { published })

    test('an owner with the role admin publishes', async () => {
        const { id } = await insert(publisher, REPORTS, report(publisher))
        await publish(publisher, id, true)
        expect(await reads(member, id)).toBe(true)
    })

    test('an editor share with the role admin publishes', async () => {
        const { id } = await makeReport()
        await publish(adminEditor, id, true)
        expect(await reads(member, id)).toBe(true)
    })

    test('another owner or admin with no share does not publish a draft', async () => {
        const draft = await makeReport()
        for (const client of [boss, admin]) {
            await expect(publish(client, draft.id, true)).rejects.toMatchObject(unseen)
        }
    })

    test('a member, a guest and a viewer share do not publish or unpublish', async () => {
        const draft = await makeReport()
        const open = await makeReport({ published: true })
        for (const client of [member, guest]) {
            await expect(publish(client, draft.id, true)).rejects.toMatchObject(unseen)
        }
        await expect(publish(member, open.id, false)).rejects.toMatchObject(denied)
        await expect(publish(guest, open.id, false)).rejects.toMatchObject(unseen)
        await expect(publish(viewer, draft.id, true)).rejects.toMatchObject(denied)
        await expect(publish(viewer, open.id, false)).rejects.toMatchObject(denied)
    })

    test('a member and a guest do not create a published report', async () => {
        for (const client of [member, guest]) {
            const row = report(client, { published: true })
            await expect(insert(client, REPORTS, row)).rejects.toMatchObject(denied)
        }
    })

    test('an owner and an editor share with the role member do not publish', async () => {
        const { id } = await makeReport()
        for (const client of [author, editor]) {
            await expect(publish(client, id, true)).rejects.toMatchObject(denied)
        }
    })

    test('a member creates a draft that sends published false', async () => {
        const { id } = await insert(member, REPORTS, report(member, { published: false }))
        expect(await reads(member, id)).toBe(true)
    })

    test('a member changes the title of a published report, and does not unpublish it', async () => {
        const { id } = await makeReport()
        await publish(adminEditor, id, true)
        for (const client of [author, editor]) {
            // The present value of `published` is no change
            await update(client, REPORTS, id, { title: `Of ${client.id}`, published: true })
            expect(await titleOf(author, id)).toBe(`Of ${client.id}`)
            await expect(publish(client, id, false)).rejects.toMatchObject(denied)
        }
    })
})

describe('the fields that only the server writes', () => {
    const fields: [string, Row[string]][] = [
        // Not the source of the definition: the value that a field has is no change
        ['source', 'widgets.other'],
        ['published_by', 'a user'],
        ['broken', { reason: 'gone' }],
        ['shipped_key', 'widgets.lines'],
        ['shipped_revision', 1],
    ]
    // The id of a user is not known before the sign-in
    const sent = (value: Row[string]) => (value === 'a user' ? member.id : value)
    const refusalOf = (field: string) => ({ ...denied, message: expect.stringContaining(field) })

    // An owner with the highest role: no role writes them
    test.each(fields)('no client writes %s at a create', async (field, value) => {
        const row = report(boss, { [field]: sent(value) })
        await expect(insert(boss, REPORTS, row)).rejects.toMatchObject(refusalOf(field))
    })

    test.each(fields)('no client writes %s at an update', async (field, value) => {
        const { id } = await insert(boss, REPORTS, report(boss))
        await expect(update(boss, REPORTS, id, { [field]: sent(value) })).rejects.toMatchObject(
            refusalOf(field)
        )
    })

    test('a create that sends null in each of them passes', async () => {
        const nulls = Object.fromEntries(fields.map(([field]) => [field, null]))
        const { id } = await insert(member, REPORTS, report(member, nulls))
        expect(await reads(member, id)).toBe(true)
    })
})

describe('delete', () => {
    test('the owner deletes a draft and a published report', async () => {
        for (const published of [false, true]) {
            const { id, owner } = await makeReport({ published })
            await remove(owner, REPORTS, id)
            expect(await reads(owner, id)).toBe(false)
        }
    })

    test('another owner or admin deletes a published report', async () => {
        for (const client of [boss, admin]) {
            const { id, owner } = await makeReport({ published: true })
            await remove(client, REPORTS, id)
            expect(await reads(owner, id)).toBe(false)
        }
    })

    test('another owner or admin does not delete a draft', async () => {
        const { id } = await makeReport()
        for (const client of [boss, admin]) {
            await expect(remove(client, REPORTS, id)).rejects.toMatchObject(unseen)
        }
    })

    test('a member and a guest do not delete', async () => {
        const draft = await makeReport()
        const open = await makeReport({ published: true })
        for (const client of [member, guest]) {
            await expect(remove(client, REPORTS, draft.id)).rejects.toMatchObject(unseen)
        }
        await expect(remove(member, REPORTS, open.id)).rejects.toMatchObject(denied)
        await expect(remove(guest, REPORTS, open.id)).rejects.toMatchObject(unseen)
    })

    test('a viewer share and an editor share of a member do not delete', async () => {
        for (const published of [false, true]) {
            const { id } = await makeReport({ published })
            for (const client of [viewer, editor]) {
                await expect(remove(client, REPORTS, id)).rejects.toMatchObject(denied)
            }
        }
    })

    test('an admin with an editor share does not delete a draft of another user', async () => {
        const { id } = await makeReport()
        expect(await reads(adminEditor, id)).toBe(true)
        await expect(remove(adminEditor, REPORTS, id)).rejects.toMatchObject(denied)
    })

    test('a shipped report is not deleted, not by its owner and not by an admin', async () => {
        const { token } = await server.signInAs('user@tinycld.org')
        const connection = await connectAs(server, { token })
        onTestFinished(() => connection.close())
        const found = await rows(admin, REPORTS)
        const shipped = found.find(row => row.shipped_key === 'widgets.orders')
        expect(shipped).toBeDefined()
        const id = String(shipped?.id)
        const owner = { id: String(shipped?.owner), connection }
        for (const client of [owner, admin, boss]) {
            await expect(remove(client, REPORTS, id)).rejects.toMatchObject(denied)
        }
        expect(await reads(member, id)).toBe(true)
    })

    test('the shares of a deleted report go away', async () => {
        const { id, owner } = await makeReport()
        await remove(owner, REPORTS, id)
        expect(await sharesOf(viewer, id)).toEqual([])
        expect(await sharesOf(editor, id)).toEqual([])
    })
})

describe('change shares', () => {
    test('the owner and an editor share add, change and delete a share', async () => {
        const { id } = await makeReport()
        for (const client of [author, editor]) {
            const added = await share(client, id, { user: member.id }, 'viewer')
            await update(client, SHARES, added.id, { role: 'editor' })
            expect(await reads(member, id)).toBe(true)
            await remove(client, SHARES, added.id)
            expect(await reads(member, id)).toBe(false)
        }
    })

    test('a viewer share changes no share and does not make itself an editor', async () => {
        const { id, viewerShare, editorShare } = await makeReport()
        await expect(share(viewer, id, { user: member.id }, 'viewer')).rejects.toMatchObject(denied)
        await expect(
            update(viewer, SHARES, viewerShare.id, { role: 'editor' })
        ).rejects.toMatchObject(denied)
        await expect(remove(viewer, SHARES, viewerShare.id)).rejects.toMatchObject(denied)
        await expect(remove(viewer, SHARES, editorShare.id)).rejects.toMatchObject(unseen)
    })

    // A create check counts each row, so this proves that the new row does not allow itself
    test('a user with no share does not give itself or its group a share', async () => {
        const draft = await makeReport()
        const open = await makeReport({ published: true })
        for (const client of [boss, admin, member, guest]) {
            // No group takes a guest (`org-guest-groups.test.ts`)
            const group = await makeGroup(...(client === guest ? [] : [client]))
            for (const { id } of [draft, open]) {
                await expect(
                    share(client, id, { user: client.id }, 'editor')
                ).rejects.toMatchObject(denied)
                await expect(
                    share(client, id, { group_id: group.id }, 'editor')
                ).rejects.toMatchObject(denied)
            }
        }
    })

    // Two new rows of one write must not allow each other
    test('two shares in one write do not give the user a share', async () => {
        const { id } = await makeReport()
        const group = await makeGroup(member)
        const made = [
            shareRow(id, { user: member.id }, 'editor'),
            shareRow(id, { group_id: group.id }, 'editor'),
        ]
        await expect(
            member.connection.write(
                made.map(row => ({ op: 'insert' as const, collection: SHARES, row }))
            )
        ).rejects.toMatchObject(denied)
        expect(await reads(member, id)).toBe(false)
    })

    test('a user with no share does not change or delete a share', async () => {
        const { viewerShare } = await makeReport({ published: true })
        for (const client of [boss, admin, member, guest]) {
            await expect(
                update(client, SHARES, viewerShare.id, { role: 'editor' })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, SHARES, viewerShare.id)).rejects.toMatchObject(unseen)
        }
    })

    test('an editor does not move a share to a report that the editor does not manage', async () => {
        const { viewerShare } = await makeReport()
        const closed = await insert(member, REPORTS, report(member))
        await expect(
            update(editor, SHARES, viewerShare.id, { report: closed.id })
        ).rejects.toMatchObject(denied)
    })

    // The update check leaves out the updated row, so the only share of an editor cannot change itself. Accepted
    test('an editor cannot change the role of its only share, and can delete it', async () => {
        const { id, editorShare } = await makeReport()
        await expect(
            update(editor, SHARES, editorShare.id, { role: 'viewer' })
        ).rejects.toMatchObject(denied)
        await remove(editor, SHARES, editorShare.id)
        expect(await reads(editor, id)).toBe(false)
    })

    test('the second share of a user or a group on a report is a conflict', async () => {
        const { id } = await makeReport()
        await expect(share(author, id, { user: viewer.id }, 'editor')).rejects.toMatchObject(taken)
        const group = await makeGroup()
        await share(author, id, { group_id: group.id }, 'viewer')
        await expect(share(author, id, { group_id: group.id }, 'editor')).rejects.toMatchObject(
            taken
        )
    })
})

describe('the target of a share', () => {
    const createRefused = async (client: Client, id: string, target: object) => {
        const row = { id: newId(), report: id, role: 'viewer', ...target }
        await expect(insert(client, SHARES, row)).rejects.toMatchObject(denied)
    }

    test('a new share does not name both a user and a group', async () => {
        const { id } = await makeReport()
        const group = await makeGroup()
        await createRefused(author, id, { user: member.id, group_id: group.id })
    })

    test('a new share does not name neither a user nor a group', async () => {
        const { id } = await makeReport()
        await createRefused(author, id, {})
        await createRefused(editor, id, { user: null, group_id: null })
    })

    test('a change does not give a share both targets or none', async () => {
        const { id, viewerShare } = await makeReport()
        const group = await makeGroup()
        const groupShare = await share(author, id, { group_id: group.id }, 'viewer')
        const changes: [string, Row][] = [
            [viewerShare.id, { group_id: group.id }],
            [viewerShare.id, { user: null }],
            [groupShare.id, { user: member.id }],
            [groupShare.id, { group_id: null }],
        ]
        for (const [shareId, set] of changes) {
            await expect(update(author, SHARES, shareId, set)).rejects.toMatchObject(denied)
        }
    })

    test('the owner of the report gets no share', async () => {
        const { id } = await makeReport()
        for (const client of [author, editor]) {
            await createRefused(client, id, { user: author.id, role: 'editor' })
        }
    })
})

describe('read shares', () => {
    test('a manager reads each share, a viewer only its own, another user none', async () => {
        const { id, viewerShare, editorShare, adminShare } = await makeReport({ published: true })
        const all = [viewerShare.id, editorShare.id, adminShare.id].sort()
        for (const client of [publisher, editor, adminEditor]) {
            expect((await sharesOf(client, id)).sort()).toEqual(all)
        }
        expect(await sharesOf(viewer, id)).toEqual([viewerShare.id])
        for (const client of [boss, admin, member, guest]) {
            expect(await sharesOf(client, id)).toEqual([])
        }
    })
})

describe('a share of a group', () => {
    test('a viewer group reads the report and its own share, and changes nothing', async () => {
        const inGroup = await clients.signIn('member')
        await server.hooks.settled()
        const group = await makeGroup(inGroup)
        const { id } = await makeReport()
        const added = await share(author, id, { group_id: group.id }, 'viewer')
        expect(await reads(inGroup, id)).toBe(true)
        expect(await sharesOf(inGroup, id)).toEqual([added.id])
        await expect(rename(inGroup, id)).rejects.toMatchObject(denied)
        await expect(remove(inGroup, REPORTS, id)).rejects.toMatchObject(denied)
        await expect(share(inGroup, id, { user: member.id }, 'viewer')).rejects.toMatchObject(
            denied
        )
        await expect(update(inGroup, SHARES, added.id, { role: 'editor' })).rejects.toMatchObject(
            denied
        )
        expect(await reads(member, id)).toBe(false)
    })

    test('an editor group changes the definition and the other shares, and does not delete', async () => {
        const group = await makeGroup(member)
        const { id, viewerShare } = await makeReport()
        const added = await share(author, id, { group_id: group.id }, 'editor')
        await rename(member, id)
        expect(await titleOf(author, id)).toBe('Changed')
        expect(await sharesOf(member, id)).toHaveLength(4)
        await update(member, SHARES, viewerShare.id, { role: 'editor' })
        await remove(member, SHARES, viewerShare.id)
        const more = await share(member, id, { user: boss.id }, 'viewer')
        expect(await reads(boss, id)).toBe(true)
        await remove(member, SHARES, more.id)
        await expect(remove(member, REPORTS, id)).rejects.toMatchObject(denied)
        // The only share that makes them editors cannot change itself
        await expect(update(member, SHARES, added.id, { role: 'viewer' })).rejects.toMatchObject(
            denied
        )
    })

    test('a member who leaves the group loses the report at once', async () => {
        const group = await makeGroup(member)
        const { id } = await makeReport()
        await share(author, id, { group_id: group.id }, 'editor')
        expect(await reads(member, id)).toBe(true)
        await remove(boss, 'group_members', String(group.memberships[0]?.id))
        expect(await reads(member, id)).toBe(false)
        expect(await sharesOf(member, id)).toEqual([])
        await expect(rename(member, id)).rejects.toMatchObject(unseen)
    })
})

describe('create and the owner', () => {
    test('a user creates a report of its own, not one of another user', async () => {
        const made = await insert(member, REPORTS, report(member))
        expect(await rows(member, REPORTS)).toContainEqual(
            expect.objectContaining({ id: made.id, published: false })
        )
        await expect(insert(member, REPORTS, report(author))).rejects.toMatchObject(denied)
        await expect(insert(admin, REPORTS, report(author))).rejects.toMatchObject(denied)
    })

    test('the title is not empty', async () => {
        await expect(insert(member, REPORTS, report(member, { title: '' }))).rejects.toMatchObject(
            denied
        )
        const { id } = await makeReport()
        for (const client of [author, editor]) {
            await expect(update(client, REPORTS, id, { title: '' })).rejects.toMatchObject(denied)
        }
    })

    test('an owner who is in no editor group does not give the report away', async () => {
        const { id } = await makeReport()
        await expect(update(author, REPORTS, id, { owner: member.id })).rejects.toMatchObject(
            denied
        )
    })

    // The rules permit it: the update rule holds through the group before and after. The hook in `saved.ts` refuses it
    test('an owner who is in an editor group of the report does not give it away', async () => {
        const group = await makeGroup(author)
        const { id } = await makeReport()
        await share(author, id, { group_id: group.id }, 'editor')
        await expect(update(author, REPORTS, id, { owner: member.id })).rejects.toMatchObject({
            code: 'rejected',
            reason: 'read_only',
        })
        expect(await reads(member, id)).toBe(false)
    })

    test('an editor does not take the report or give it to a third user', async () => {
        const { id } = await makeReport()
        for (const client of [editor, adminEditor]) {
            for (const owner of [client.id, member.id]) {
                await expect(update(client, REPORTS, id, { owner })).rejects.toMatchObject(denied)
            }
        }
    })

    test('an editor does not take the report and delete it in one write', async () => {
        const { id } = await makeReport()
        await expect(
            editor.connection.write([
                { op: 'update', collection: REPORTS, id, set: { owner: editor.id } },
                { op: 'delete', collection: REPORTS, id },
            ])
        ).rejects.toMatchObject(denied)
        expect(await reads(author, id)).toBe(true)
    })
})

describe('a delete of the owner', () => {
    async function deleteUser({ id, connection }: SignedInClient, query = '') {
        // The end of the session is an error of an open connection
        connection.close()
        const answer = await boss.fetch(`/api/auth/admin/users/${id}${query}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        expect(answer.status).toBe(200)
    }

    async function leaverWithReport() {
        const leaver = await clients.signIn('member')
        await server.hooks.settled()
        const { id } = await insert(leaver, REPORTS, report(leaver))
        await share(leaver, id, { user: viewer.id }, 'viewer')
        return { leaver, id }
    }

    const ownerOf = async (id: string) =>
        (await rows(viewer, REPORTS)).find(row => row.id === id)?.owner

    test('with no new owner, the report stays', async () => {
        const { leaver, id } = await leaverWithReport()
        await deleteUser(leaver)
        expect(await ownerOf(id)).toBe(leaver.id)
    })

    test('with a new owner, the report goes to that user', async () => {
        const { leaver, id } = await leaverWithReport()
        await deleteUser(leaver, `?transferTo=${member.id}`)
        expect(await ownerOf(id)).toBe(member.id)
    })
})
