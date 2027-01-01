import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type JsonValue, newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    type Client,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { inTime, startWithLog } from '@tinycld/core/server/internal/server-log'
import { finishReportCheck } from '@tinycld/core/server/internal/test-server'
import { contentVersion } from '@tinycld/core/shared/internal/reports/version'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// Writes as the server code that keeps the shipped reports: with full authority
const PROBE = `
import { rpc } from 'ferrobase:server'

rpc.define('core.probeSaved', async ({ op, record, id, set }, ctx) => {
    const db = ctx.admin.db
    if (op === 'create') return db.create('core/reports', record)
    if (op === 'batch') return db.batch(record)
    return db.update('core/reports', id, set)
})
`

const REPORTS = 'core/reports'
const SHARES = 'core/report_shares'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let author: SignedInClient
let editor: SignedInClient
let publisher: SignedInClient
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const directory = join(app.dir, 'packages/core/server')
    const entry = join(directory, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(directory, 'probe.ts'), PROBE)
    // Beside the app, so `app.remove()` removes the log too
    const logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithLog(logs, binary =>
        startServer({ app: app.dir, binary, env: 'firstrun' })
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
    publisher = await clients.signIn('admin')
    author = await clients.signIn('member')
    editor = await clients.signIn('member')
    await finishReportCheck(server, boss)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const SPEC = { source: 'widgets.orders' }

const report = (owner: Client, values: Row = {}) => ({
    id: newId(),
    owner: owner.id,
    title: 'Sales',
    spec: SPEC,
    ...values,
})

const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })

async function stored(client: Client, id: string) {
    const found = (await rows(client, REPORTS)).find(row => row.id === id)
    if (found === undefined) throw new Error(`no report ${id}`)
    return found
}

const make = (owner: Client, values: Row = {}) => insert(owner, REPORTS, report(owner, values))

async function makeShared() {
    const { id } = await make(author)
    const share = { id: newId(), report: id, user: editor.id, role: 'editor' }
    await insert(author, SHARES, share)
    return id
}

const probe = (args: Row) => boss.connection.call('core.probeSaved', args)
const serverCreate = (record: Row) => probe({ op: 'create', record })
const serverUpdate = (id: string, set: Row) => probe({ op: 'update', id, set })

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

describe('the definition of a report', () => {
    test('a create and a change give the source', async () => {
        const { id } = await make(author)
        expect((await stored(author, id)).source).toBe('widgets.orders')
        await update(author, REPORTS, id, { spec: { source: 'widgets.lines', columns: ['a'] } })
        expect((await stored(author, id)).source).toBe('widgets.lines')
    })

    // The hook compares the sizes before it parses
    test('a change to a definition of the same size gives the source and clears `broken`', async () => {
        const { id } = await make(author, { spec: { source: 'widgets.a' } })
        await serverUpdate(id, { broken: { reason: 'gone' } })
        await update(author, REPORTS, id, { spec: { source: 'widgets.b' } })
        expect(await stored(author, id)).toMatchObject({ source: 'widgets.b', broken: null })
        await serverUpdate(id, { spec: { source: 'widgets.c' } })
        expect((await stored(author, id)).source).toBe('widgets.c')
    })

    test.each([
        ['no source', {}],
        ['a source that is no text', { source: 7 }],
        ['an empty source', { source: ' ' }],
        ['a list', []],
    ])('a definition with %s is refused', async (_name, spec) => {
        const isRefused = refused('invalid_spec', 'spec')
        await expect(make(author, { spec })).rejects.toMatchObject(isRefused)
        const { id } = await make(author)
        await expect(update(author, REPORTS, id, { spec })).rejects.toMatchObject(isRefused)
        expect(await stored(author, id)).toMatchObject({ spec: SPEC, source: SPEC.source })
    })

    // The source is copied to a field with an index
    test('a source has at most 200 characters, also from server code', async () => {
        const longest = '😀'.repeat(200)
        const { id } = await make(author, { spec: { source: longest } })
        expect((await stored(author, id)).source).toBe(longest)
        const spec = { source: `${longest}x` }
        const ofPerson = {
            ...refused('invalid_spec', 'spec'),
            message: 'The source of a report has at most 200 characters.',
        }
        await expect(make(author, { spec })).rejects.toMatchObject(ofPerson)
        await expect(update(author, REPORTS, id, { spec })).rejects.toMatchObject(ofPerson)
        const ofServer = {
            ...refused('invalid_spec', 'spec'),
            message: `The source of the report ${id} has at most 200 characters.`,
        }
        await expect(serverUpdate(id, { spec })).rejects.toMatchObject(ofServer)
        await expect(serverCreate(report(author, { spec }))).rejects.toMatchObject(
            refused('invalid_spec', 'spec')
        )
    })

    const MOST = 128 * 1024
    const MOST_PARTS = 10_000
    const FEWER = 'Remove some of its columns, filters or groups.'
    const tooLarge = (message: string) => ({ ...refused('spec_too_large', 'spec'), message })
    const TOO_MANY_BYTES = tooLarge('The definition of a report has at most 128 KiB.')
    const TOO_MANY_PARTS = tooLarge(
        `The definition of a report has at most 10,000 names and values. ${FEWER}`
    )

    /** A definition of 128 KiB with `count` parts, of values that have `parts` each. `end` is its last character. */
    const dense = (
        count: number,
        parts: number,
        valueAt: (index: number) => JsonValue,
        end = 'x'
    ) => {
        // The definition, its three keys and their values
        const free = count - 7
        const length = Math.floor(free / parts)
        const rest = Array.from({ length: free - length * parts }, () => null)
        const rows = [...Array.from({ length }, (_, index) => valueAt(index)), ...rest]
        const spec = { source: 'widgets.orders', rows, text: '' }
        return { ...spec, text: end.padStart(MOST - bytesOf(spec), 'x') }
    }

    // The forms that take the most time of the hooks. An object with new keys takes more than one with the same keys
    test.each<[string, number, (index: number) => JsonValue]>([
        ['empty objects', 1, () => ({})],
        ['lists in lists', 5, () => [[[[[]]]]]],
        ['objects with a new key', 3, index => ({ [index.toString(36)]: {} })],
    ])('128 KiB with 10,000 parts of %s are saved, and one part more is refused', async (_name, parts, valueAt) => {
        const save = (id: string, set: Row) =>
            inTime(server, () => update(publisher, REPORTS, id, set))
        const spec = dense(MOST_PARTS, parts, valueAt)
        const { id } = await inTime(server, () => make(publisher, { spec }))
        expect(bytesOf(spec)).toBe(MOST)
        await save(id, { title: 'Changed' })
        await save(id, { published: true })
        // Only the end differs, so a comparison goes through all parts
        await save(id, { spec: dense(MOST_PARTS, parts, valueAt, 'y') })
        await inTime(server, () => serverUpdate(id, { broken: { reason: 'gone' } }))
        await save(id, { spec })
        expect((await stored(publisher, id)).broken).toBeNull()

        const over = dense(MOST_PARTS + 1, parts, valueAt)
        const isRefused = { cause: TOO_MANY_PARTS }
        const saveNew = inTime(server, () => make(publisher, { spec: over }))
        await expect(saveNew).rejects.toMatchObject(isRefused)
        await expect(save(id, { spec: over })).rejects.toMatchObject(isRefused)
        await remove(publisher, REPORTS, id)
    })

    // The hook sees the size with no parse, so small objects are refused as one text is. A frame of a client has at most
    // 1 MiB, so nobody sends much more than the last
    test.each([
        [MOST + 1, 0],
        [1_040_000, 0],
        [1_040_000, 300_000],
    ])('a definition of %i bytes with %i objects is refused', async (bytes, objects) => {
        const spec = { ...SPEC, rows: Array.from({ length: objects }, () => ({})), text: '' }
        spec.text = 'x'.repeat(bytes - bytesOf(spec))
        const { id } = await make(author)
        await expect(make(author, { spec })).rejects.toMatchObject(TOO_MANY_BYTES)
        await expect(update(author, REPORTS, id, { spec })).rejects.toMatchObject(TOO_MANY_BYTES)
    })

    test('too many parts from server code fail with the name of the report', async () => {
        const { id } = await make(author)
        const spec = { ...SPEC, rows: Array.from({ length: MOST_PARTS }, () => 0) }
        await expect(serverUpdate(id, { spec })).rejects.toMatchObject(
            tooLarge(
                `The definition of the report ${id} has at most 10,000 names and values. ${FEWER}`
            )
        )
    })

    test('the limit counts bytes, not characters', async () => {
        const spec = { source: 'widgets.orders', text: 'é'.repeat(MOST / 2) }
        await expect(make(author, { spec })).rejects.toMatchObject(
            refused('spec_too_large', 'spec')
        )
    })

    test('a definition over the limit from server code fails with the name of the report', async () => {
        // One text: a function has too little memory for so many objects, and then ends before the hook
        const spec = { ...SPEC, text: 'x'.repeat(MOST) }
        const nameOf = (name: string) => ({
            ...refused('spec_too_large', 'spec'),
            message: `The definition of the report ${name} has at most 128 KiB.`,
        })
        const shipped = report(publisher, { shipped_key: 'widgets.large' })
        await expect(serverCreate({ ...shipped, spec })).rejects.toMatchObject(
            nameOf('widgets.large')
        )
        await serverCreate(shipped)
        const { id } = shipped
        await expect(serverUpdate(id, { spec })).rejects.toMatchObject(nameOf('widgets.large'))
        const { id: other } = await make(author)
        await expect(serverUpdate(other, { spec })).rejects.toMatchObject(nameOf(other))
    })

    test('a new definition clears `broken`, and another change does not', async () => {
        const spec = { ...SPEC, columns: ['a'] }
        const { id } = await make(author, { spec })
        const broken = { reason: 'gone' }
        await serverUpdate(id, { broken })
        await update(author, REPORTS, id, { title: 'Renamed' })
        // The same definition is no change, also with its keys in another order
        await update(author, REPORTS, id, { spec: { columns: ['a'], ...SPEC } })
        expect(await stored(author, id)).toMatchObject({ title: 'Renamed', broken })
        await update(author, REPORTS, id, { spec: { source: 'widgets.lines' } })
        expect((await stored(author, id)).broken).toBeNull()
    })
})

describe('the time of a change', () => {
    test('it is the clock of the server, whatever the client sends', async () => {
        const start = Date.now()
        const isNow = async (id: string) => {
            const { updated } = await stored(author, id)
            expect(updated).toBeGreaterThanOrEqual(start)
            expect(updated).toBeLessThanOrEqual(Date.now())
        }
        const sent: Row[] = [{}, { updated: 5 }, { updated: Date.now() + 9e8 }]
        for (const values of sent) {
            const { id } = await make(author, values)
            await isNow(id)
            await serverUpdate(id, { updated: 5 })
            await update(author, REPORTS, id, { title: 'Changed', ...values })
            await isNow(id)
        }
    })
})

// The builder sends the version that it knows as a negative `updated`
describe('a save that knows a version', () => {
    const versionOf = ({ title, description, spec }: Row) =>
        contentVersion({ title: String(title), description: String(description ?? ''), spec })

    test('passes with the version of the stored content, which a publish does not change', async () => {
        const { id } = await make(publisher)
        const known = versionOf(await stored(publisher, id))
        await update(publisher, REPORTS, id, { published: true })
        await update(publisher, REPORTS, id, { title: 'Mine', updated: -known })
        const row = await stored(publisher, id)
        expect(row.title).toBe('Mine')
        expect(row.updated).toBeGreaterThan(0)
    })

    test('is refused when the content has another one, which the refusal names', async () => {
        const { id } = await make(author)
        const known = versionOf(await stored(author, id))
        await update(author, REPORTS, id, { title: 'Theirs' })
        const theirs = versionOf(await stored(author, id))
        await expect(
            update(author, REPORTS, id, { description: 'Mine', updated: -known })
        ).rejects.toMatchObject(refused('changed_elsewhere', String(theirs)))
        expect((await stored(author, id)).description ?? '').toBe('')
        await update(author, REPORTS, id, { description: 'Mine', updated: -theirs })
        expect((await stored(author, id)).description).toBe('Mine')
    })
})

describe('publish', () => {
    test('the server says who published, and nobody after the return to a draft', async () => {
        const created = await make(publisher, { published: true })
        expect((await stored(publisher, created.id)).published_by).toBe(publisher.id)

        const { id } = await make(publisher)
        expect((await stored(publisher, id)).published_by).toBeNull()
        await update(publisher, REPORTS, id, { published: true })
        expect((await stored(publisher, id)).published_by).toBe(publisher.id)
        await update(publisher, REPORTS, id, { title: 'Changed' })
        expect((await stored(publisher, id)).published_by).toBe(publisher.id)
        await update(publisher, REPORTS, id, { published: false })
        expect((await stored(publisher, id)).published_by).toBeNull()
    })
})

describe('the owner', () => {
    test('an owner in an editor group of the report does not give it away', async () => {
        const group = await insert(boss, 'user_groups', { id: newId(), name: `Group ${newId()}` })
        const member = { id: newId(), group_id: group.id, user: author.id }
        await insert(boss, 'group_members', member)
        const { id } = await make(author)
        const share = { id: newId(), report: id, group_id: group.id, role: 'editor' }
        await insert(author, SHARES, share)
        await expect(update(author, REPORTS, id, { owner: editor.id })).rejects.toMatchObject(
            refused('read_only', 'owner')
        )
        expect((await stored(author, id)).owner).toBe(author.id)
    })
})

describe('the texts', () => {
    test('a title is trimmed, and is not only spaces', async () => {
        const { id } = await make(author, { title: '  Sales ' })
        expect((await stored(author, id)).title).toBe('Sales')
        const isRefused = refused('title_required', 'title')
        await expect(make(author, { title: '  ' })).rejects.toMatchObject(isRefused)
        await expect(update(author, REPORTS, id, { title: ' \n' })).rejects.toMatchObject(isRefused)
    })

    // An emoji is one character of the limit
    test.each([
        ['title', 200, 'title_too_long'],
        ['description', 2_000, 'description_too_long'],
    ])('a %s has at most %i characters', async (field, most, reason) => {
        const longest = '😀'.repeat(most)
        const { id } = await make(author, { [field]: longest })
        expect((await stored(author, id))[field]).toBe(longest)
        const isRefused = refused(reason, field)
        const values = { [field]: `${longest}x` }
        await expect(make(author, values)).rejects.toMatchObject(isRefused)
        await expect(update(author, REPORTS, id, values)).rejects.toMatchObject(isRefused)
    })
})

describe('a write of server code', () => {
    // The update rule of a manager needs `published_by`: each published report has one, and no draft has one
    test('a published report names a publisher, and a draft names nobody', async () => {
        const { id } = report(author)
        await serverCreate(report(author, { id, published: true }))
        expect((await stored(author, id)).published_by).toBe(author.id)

        await serverUpdate(id, { published: false })
        expect((await stored(author, id)).published_by).toBeNull()
        await expect(update(boss, REPORTS, id, { title: 'Changed' })).rejects.toMatchObject({
            code: 'not_found',
        })

        await serverUpdate(id, { published: true })
        await update(boss, REPORTS, id, { published: false })
        expect((await stored(author, id)).published).toBe(false)
    })

    test('a shipped report passes with its own values, and gets the source', async () => {
        const values = {
            shipped_key: 'widgets.orders',
            shipped_revision: 1,
            published: true,
            published_by: publisher.id,
            updated: 5,
        }
        const { id } = report(publisher)
        await serverCreate(report(publisher, { id, ...values }))
        expect(await stored(boss, id)).toMatchObject({
            ...values,
            source: 'widgets.orders',
        })
        const spec = { source: 'widgets.lines' }
        await serverUpdate(id, { spec, shipped_revision: 2, broken: { reason: 'gone' } })
        expect(await stored(boss, id)).toMatchObject({
            source: 'widgets.lines',
            shipped_revision: 2,
            broken: { reason: 'gone' },
            updated: 5,
        })
    })

    test('a create with no time gets the clock', async () => {
        const start = Date.now()
        const { id } = report(publisher)
        await serverCreate(report(publisher, { id, published: true }))
        expect((await stored(boss, id)).updated).toBeGreaterThanOrEqual(start)
    })

    test('a definition with no source fails with the name of the report', async () => {
        const nameOf = (name: string) => ({
            ...refused('invalid_spec', 'spec'),
            message: `The definition of the report ${name} needs a source.`,
        })
        const shipped = report(publisher, { shipped_key: 'widgets.none' })
        await expect(serverCreate({ ...shipped, spec: {} })).rejects.toMatchObject(
            nameOf('widgets.none')
        )
        const { id } = await make(author)
        await expect(serverUpdate(id, { spec: { source: ' ' } })).rejects.toMatchObject(nameOf(id))
        expect(await stored(author, id)).toMatchObject({ spec: SPEC, source: SPEC.source })
    })

    test.each([
        ['title', ' ', 'title_required', 'The report widgets.texts needs a title.'],
        [
            'title',
            'x'.repeat(201),
            'title_too_long',
            'The title of the report widgets.texts has at most 200 characters.',
        ],
        [
            'description',
            'x'.repeat(2_001),
            'description_too_long',
            'The description of the report widgets.texts has at most 2,000 characters.',
        ],
    ])('a wrong %s fails with the name of the report', async (field, text, reason, message) => {
        const isRefused = { ...refused(reason, field), message }
        const shipped = report(publisher, { shipped_key: 'widgets.texts', published: true })
        const values = { [field]: text }
        await expect(serverCreate({ ...shipped, ...values })).rejects.toMatchObject(isRefused)
        await serverCreate(shipped)
        await expect(serverUpdate(shipped.id, values)).rejects.toMatchObject(isRefused)
        expect((await stored(boss, shipped.id)).title).toBe('Sales')
        // The key is unique, and nobody can delete a shipped report
        await serverUpdate(shipped.id, { shipped_key: null })
    })

    test('a report can get more than 200 shares', async () => {
        const { id } = await make(author)
        const groups = Array.from({ length: 201 }, () => newId())
        // In parts, for the time of the hook of the audit log
        for (let first = 0; first < groups.length; first += 50) {
            const part = groups.slice(first, first + 50)
            const made = part.map(group => ({
                create: 'user_groups',
                record: { id: group, name: `Group ${group}` },
            }))
            const shared = part.map(group_id => ({
                create: SHARES,
                record: { id: newId(), report: id, group_id, role: 'viewer' },
            }))
            await probe({ op: 'batch', record: [...made, ...shared] })
        }
        const shares = (await rows(author, SHARES)).filter(row => row.report === id)
        expect(shares).toHaveLength(201)
    })
})

describe('the audit log', () => {
    /** The entries of a record, as a manager who is not the owner. Each time is a millisecond, so they have no order. */
    const entriesOf = async (record: string) =>
        (await rows(boss, 'core/audit_logs')).filter(entry => entry.resource_id === record)
    const HIDDEN = '[redacted]'
    const hidden = { before: HIDDEN, after: HIDDEN, redacted: true }
    const SECRETS = {
        title: 'Private title',
        description: 'Private words',
        spec: { source: 'private.source' },
    }

    async function entryOf(record: string, verb: string) {
        const found = (await entriesOf(record)).filter(entry => entry.verb === verb)
        expect(found).toHaveLength(1)
        return found[0]
    }

    async function hasNoSecret(record: string) {
        const text = JSON.stringify(await entriesOf(record))
        for (const secret of [/private/i, /secret/i]) expect(text).not.toMatch(secret)
    }

    test('a draft shows that it was made, changed, shared and deleted, and no text of it', async () => {
        const { id } = await make(author, SECRETS)
        expect(await entryOf(id, 'created')).toMatchObject({
            actor: author.id,
            resource_type: REPORTS,
            resource_label: null,
        })
        const share = { id: newId(), report: id, user: editor.id, role: 'editor' }
        await insert(author, SHARES, share)
        expect(await entryOf(share.id, 'created')).toMatchObject({
            actor: author.id,
            resource_type: SHARES,
        })
        const set = {
            title: 'Secret title',
            description: 'Secret words',
            spec: { source: 'secret.source' },
        }
        // The draft has a share now, and it is still a draft
        await update(editor, REPORTS, id, set)
        expect(await entryOf(id, 'updated')).toMatchObject({
            actor: editor.id,
            resource_label: null,
            changes: { title: hidden, description: hidden, spec: hidden, source: hidden },
        })
        await remove(author, REPORTS, id)
        expect(await entryOf(id, 'deleted')).toMatchObject({
            resource_label: null,
            snapshot: {
                title: HIDDEN,
                description: HIDDEN,
                spec: HIDDEN,
                source: HIDDEN,
                owner: author.id,
            },
        })
        expect(await entryOf(share.id, 'deleted')).toMatchObject({ snapshot: { report: id } })
        await hasNoSecret(id)
    })

    test('a published report shows its texts and no definition', async () => {
        const { id } = await make(publisher, { title: 'Open title', published: true })
        expect((await entryOf(id, 'created'))?.resource_label).toBe('Open title')
        await update(publisher, REPORTS, id, {
            title: 'New title',
            spec: { source: 'widgets.lines' },
        })
        expect(await entryOf(id, 'updated')).toMatchObject({
            resource_label: 'New title',
            changes: { title: { before: 'Open title', after: 'New title' }, spec: hidden },
        })
        await remove(publisher, REPORTS, id)
        expect(await entryOf(id, 'deleted')).toMatchObject({
            resource_label: 'New title',
            snapshot: { title: 'New title', spec: HIDDEN, broken: HIDDEN },
        })
    })

    test('a report that goes back to a draft hides its texts from then on', async () => {
        const { id } = await make(publisher, SECRETS)
        const known = new Set<unknown>()
        async function nextEntry() {
            const added = (await entriesOf(id)).filter(entry => !known.has(entry.id))
            expect(added).toHaveLength(1)
            known.add(added[0]?.id)
            return added[0]
        }
        await nextEntry()
        // The old record is a draft, so its texts stay hidden
        await update(publisher, REPORTS, id, { published: true, title: 'Open title' })
        expect(await nextEntry()).toMatchObject({
            resource_label: null,
            changes: { title: hidden, published: { before: false, after: true } },
        })
        await update(publisher, REPORTS, id, { description: 'Open words' })
        const open = await nextEntry()
        expect(open?.resource_label).toBe('Open title')

        await update(publisher, REPORTS, id, { published: false, title: 'Secret title' })
        expect(await nextEntry()).toMatchObject({
            resource_label: null,
            changes: { title: hidden, published: { before: true, after: false } },
        })
        await update(publisher, REPORTS, id, {
            title: 'Secret name',
            description: 'Secret words',
            spec: { source: 'secret.source' },
        })
        await nextEntry()
        const text = JSON.stringify((await entriesOf(id)).filter(entry => entry.id !== open?.id))
        expect(text).not.toMatch(/secret|open title|open words/i)
        // The entry of the public time does not change
        expect((await entriesOf(id)).find(entry => entry.id === open?.id)).toEqual(open)
    })

    test('a draft that goes to a new owner at a delete of a user shows no text', async () => {
        const leaver = await clients.signIn('member')
        const { id } = await make(leaver, SECRETS)
        const before = (await stored(leaver, id)).updated
        leaver.connection.close()
        const path = `/api/auth/admin/users/${leaver.id}?transferTo=${author.id}`
        const answer = await boss.fetch(path, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        expect(answer.status).toBe(200)
        expect(await stored(author, id)).toMatchObject({ owner: author.id, updated: before })
        // The delete of a user runs no `beforeCommit` hook, so the only entry is that of the create
        expect(await entriesOf(id)).toHaveLength(1)
        await hasNoSecret(id)
        await update(author, REPORTS, id, { title: 'Secret title' })
        await hasNoSecret(id)
    })
})

test('an editor changes the texts and the definition', async () => {
    const id = await makeShared()
    await update(editor, REPORTS, id, { title: ' New ', spec: { source: 'widgets.lines' } })
    expect(await stored(author, id)).toMatchObject({ title: 'New', source: 'widgets.lines' })
})
