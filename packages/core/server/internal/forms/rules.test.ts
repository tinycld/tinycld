import { type Connection, connect, newId, type Row } from '@ferrobase/client'
import {
    connectAs,
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

type Name = 'forms' | 'form_publications' | 'form_submissions' | 'form_submission_files'

interface Client {
    connection: Connection
    fetch: TestServer['fetch']
}

interface World {
    server: TestServer
    as: Record<'owner' | 'admin' | 'member' | 'guest', Client>
    seeded: {
        form: Row
        publication: Row
        /** The answer with two files, and one of them */
        submission: Row
        file: Row
        submissions: Row[]
        files: Row[]
    }
    stop: () => Promise<void>
}

const options = { jsonFields: new Set(['definition', 'answers']) }

const insert = ({ connection }: Client, name: Name, row: Row) =>
    connection.write([{ op: 'insert', collection: `core/${name}`, row }], options)

const update = ({ connection }: Client, name: Name, id: unknown, set: Row) =>
    connection.write([{ op: 'update', collection: `core/${name}`, id: String(id), set }], options)

const remove = ({ connection }: Client, name: Name, id: unknown) =>
    connection.write([{ op: 'delete', collection: `core/${name}`, id: String(id) }])

/** The rows that the server gives to this user. */
function rows({ connection }: Client, name: Name): Promise<Row[]> {
    return new Promise((resolve, reject) => {
        const end = connection.subscribe(
            `core/${name}`,
            { where: null },
            {
                onSnapshot(found) {
                    resolve(found)
                    queueMicrotask(() => end())
                },
                onDelta() {},
                onInsert() {},
                onUpdate() {},
                onDelete() {},
                onError: reject,
            }
        )
    })
}

/** The server with the rows of `test-forms`, which no client can write, and one user of each role. */
async function startWorld(): Promise<World> {
    const server = await startCoreServer('test-forms')
    const connections: Connection[] = []
    const stop = async () => {
        for (const connection of connections) connection.close()
        await server.stop()
    }
    const signIn = async (role: string): Promise<Client> => {
        const user = await server.signIn({ role })
        const connection = await connectAs(server, user)
        connections.push(connection)
        return { connection, fetch: user.fetch }
    }
    try {
        const as = {
            owner: await signIn('owner'),
            admin: await signIn('admin'),
            member: await signIn('member'),
            guest: await signIn('guest'),
        }
        return { server, as, seeded: await seededRows(as.owner), stop }
    } catch (error) {
        // No test gets the world, so nothing else would stop the server
        await stop()
        throw error
    }
}

async function seededRows(client: Client): Promise<World['seeded']> {
    const all = async (name: Name, count: number) => {
        const found = await rows(client, name)
        expect(found, name).toHaveLength(count)
        return found
    }
    const [form] = (await all('forms', 1)) as [Row]
    const [publication] = (await all('form_publications', 1)) as [Row]
    const submissions = await all('form_submissions', 2)
    const files = await all('form_submission_files', 3)
    const submission = submissions.find(row => row.client_id === 'seed-client-1') as Row
    const file = files.find(row => row.submission === submission.id) as Row
    return { form, publication, submission, file, submissions, files }
}

const newForm = () => ({
    id: newId(),
    host: 'core:web_form',
    name: 'Order',
    slug: `order-${newId().toLowerCase()}`,
    definition: { version: 1, pages: [{ key: 'main', title: 'Order' }], fields: [] },
    is_default: false,
    archived: false,
    position: 1,
})

const newPublication = (form: unknown) => ({
    id: newId(),
    form: String(form),
    token: `${newId()}abcdef`,
    enabled: false,
    allowed_domains: '',
    require_pow: false,
    confirmation: '',
    retention_days: 90,
    max_upload_mb: 25,
})

const newSubmission = ({ seeded }: World) => ({
    id: newId(),
    form: String(seeded.form.id),
    publication: String(seeded.publication.id),
    answers: { message: 'Hello' },
    client_id: newId(),
    created: Date.now(),
})

/** A row with an upload of its own: without one, the server could refuse it for its file and not for the rule. */
async function newFileRow({ seeded }: World, client: Client) {
    const answer = await client.fetch('/api/files', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'note.txt' },
        body: 'a note',
    })
    expect(answer.ok, `upload: ${answer.status}`).toBe(true)
    const { id } = await answer.json()
    return {
        id: newId(),
        submission: String(seeded.submission.id),
        field: 'attachment',
        file: String(id),
        size: 6,
        name: 'note.txt',
    }
}

const denied = { code: 'rule_denied' }
const unseen = { code: 'not_found' }
const signedOut = { code: 'signed_out' }

let world: World
/** A connection with no valid session. */
let nobody: Client

beforeAll(async () => {
    world = await startWorld()
    const connection = connect({ url: syncUrl(world.server), auth: () => 'no-session' })
    nobody = { connection, fetch: world.server.fetch }
})

afterAll(async () => {
    nobody?.connection.close()
    await world?.stop()
})

describe.each(['owner', 'admin'] as const)('an %s', role => {
    test('creates, reads, updates and deletes a form', async () => {
        const client = world.as[role]
        const form = newForm()
        await insert(client, 'forms', form)
        await update(client, 'forms', form.id, { name: 'Renamed' })
        expect(await rows(client, 'forms')).toContainEqual(
            expect.objectContaining({ ...form, name: 'Renamed' })
        )
        await remove(client, 'forms', form.id)
        expect(await rows(client, 'forms')).not.toContainEqual(
            expect.objectContaining({ id: form.id })
        )
    })

    test('creates, reads, updates and deletes a publication', async () => {
        const client = world.as[role]
        const form = newForm()
        await insert(client, 'forms', form)
        const publication = newPublication(form.id)
        await insert(client, 'form_publications', publication)
        await update(client, 'form_publications', publication.id, { enabled: true })
        expect(await rows(client, 'form_publications')).toContainEqual(
            expect.objectContaining({ ...publication, enabled: true })
        )
        await remove(client, 'form_publications', publication.id)
        expect(await rows(client, 'form_publications')).not.toContainEqual(
            expect.objectContaining({ id: publication.id })
        )
    })

    test('reads each answer and file, and creates and updates neither', async () => {
        const client = world.as[role]
        const { submission, file, submissions, files } = world.seeded
        expect(await rows(client, 'form_submissions')).toEqual(submissions)
        expect(await rows(client, 'form_submission_files')).toEqual(files)
        await expect(
            insert(client, 'form_submissions', newSubmission(world))
        ).rejects.toMatchObject(denied)
        await expect(
            insert(client, 'form_submission_files', await newFileRow(world, client))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'form_submissions', submission.id, { answers: {} })
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'form_submission_files', file.id, { name: 'other' })
        ).rejects.toMatchObject(denied)
    })
})

describe.each(['member', 'guest'] as const)('a %s', role => {
    test('reads each form, and creates, updates and deletes none', async () => {
        const client = world.as[role]
        const { form } = world.seeded
        expect(await rows(client, 'forms')).toEqual(await rows(world.as.owner, 'forms'))
        expect(await rows(client, 'forms')).toContainEqual(form)
        await expect(insert(client, 'forms', newForm())).rejects.toMatchObject(denied)
        await expect(update(client, 'forms', form.id, { name: 'x' })).rejects.toMatchObject(denied)
        await expect(remove(client, 'forms', form.id)).rejects.toMatchObject(denied)
    })

    test('reads, creates, updates and deletes no publication', async () => {
        const client = world.as[role]
        const { publication } = world.seeded
        expect(await rows(client, 'form_publications')).toEqual([])
        // A form with no publication, so that only the rule can refuse the row
        const form = newForm()
        await insert(world.as.owner, 'forms', form)
        await expect(
            insert(client, 'form_publications', newPublication(form.id))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'form_publications', publication.id, { enabled: false })
        ).rejects.toMatchObject(unseen)
        await expect(remove(client, 'form_publications', publication.id)).rejects.toMatchObject(
            unseen
        )
    })

    test('reads, creates, updates and deletes no answer and no file', async () => {
        const client = world.as[role]
        const { submission, file } = world.seeded
        expect(await rows(client, 'form_submissions')).toEqual([])
        expect(await rows(client, 'form_submission_files')).toEqual([])
        await expect(
            insert(client, 'form_submissions', newSubmission(world))
        ).rejects.toMatchObject(denied)
        await expect(
            insert(client, 'form_submission_files', await newFileRow(world, client))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'form_submissions', submission.id, { answers: {} })
        ).rejects.toMatchObject(unseen)
        await expect(
            update(client, 'form_submission_files', file.id, { name: 'other' })
        ).rejects.toMatchObject(unseen)
        await expect(remove(client, 'form_submissions', submission.id)).rejects.toMatchObject(
            unseen
        )
        await expect(remove(client, 'form_submission_files', file.id)).rejects.toMatchObject(unseen)
    })
})

test('a connection with no session reads and writes nothing', async () => {
    const { form, publication, submission, file } = world.seeded
    const cases: [Name, Row, Row, Row][] = [
        ['forms', form, newForm(), { name: 'x' }],
        ['form_publications', publication, newPublication(form.id), { enabled: false }],
        ['form_submissions', submission, newSubmission(world), { answers: {} }],
        ['form_submission_files', file, await newFileRow(world, world.as.owner), { name: 'other' }],
    ]
    for (const [name, found, row, change] of cases) {
        await expect(rows(nobody, name)).rejects.toMatchObject(signedOut)
        await expect(insert(nobody, name, row)).rejects.toMatchObject(signedOut)
        await expect(update(nobody, name, found.id, change)).rejects.toMatchObject(signedOut)
        await expect(remove(nobody, name, found.id)).rejects.toMatchObject(signedOut)
    }
})

describe('the file of an answer', () => {
    const path = () => `/api/files/${world.seeded.file.file}`

    test.each(['owner', 'admin'] as const)('an %s gets it', async role => {
        const answer = await world.as[role].fetch(path())
        expect(answer.status).toBe(200)
        expect((await answer.arrayBuffer()).byteLength).toBe(world.seeded.file.size)
    })

    // The server gives the answer of a file that does not exist
    test.each(['member', 'guest', 'no session'] as const)('%s does not get it', async role => {
        const client = role === 'no session' ? world.server : world.as[role]
        const answer = await client.fetch(path())
        expect(answer.status).toBe(404)
        expect(await answer.json()).toMatchObject({ error: { code: 'not_found' } })
    })

    // The app reads a file through a signed URL, which needs no session
    test('only an owner or an admin gets a signed URL of it', async () => {
        const id = String(world.seeded.file.file)
        for (const [role, client] of Object.entries(world.as)) {
            const answer = await client.fetch('/api/files/sign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids: [id] }),
            })
            expect(answer.status).toBe(200)
            const signed = role === 'owner' || role === 'admin' ? [id] : []
            expect(Object.keys((await answer.json()).urls), role).toEqual(signed)
        }
    })
})

// One test, because each step needs the rows that the step before left
describe('the delete of the answers', () => {
    let own: World

    beforeAll(async () => {
        own = await startWorld()
    })

    afterAll(async () => {
        await own?.stop()
    })

    test('an owner and an admin delete files and answers, and then the form', async () => {
        const { owner, admin } = own.as
        const { form, publication, submission, submissions, files } = own.seeded
        const second = submissions.find(row => row.id !== submission.id) as Row
        const [byOwner, byAdmin] = files.filter(row => row.submission === submission.id) as [
            Row,
            Row,
        ]
        const ofSecond = files.filter(row => row.submission === second.id)

        // A form and a publication stay while they have an answer
        const conflict = { code: 'conflict' }
        await expect(remove(owner, 'forms', form.id)).rejects.toMatchObject(conflict)
        await expect(remove(owner, 'form_publications', publication.id)).rejects.toMatchObject(
            conflict
        )

        await remove(owner, 'form_submission_files', byOwner.id)
        await remove(admin, 'form_submission_files', byAdmin.id)
        expect(await rows(owner, 'form_submission_files')).toEqual(ofSecond)
        await remove(owner, 'form_submissions', submission.id)
        expect(await rows(owner, 'form_submissions')).toEqual([second])

        // This answer still has its file: the file goes with it
        expect(ofSecond).toHaveLength(1)
        await remove(admin, 'form_submissions', second.id)
        expect(await rows(owner, 'form_submissions')).toEqual([])
        expect(await rows(owner, 'form_submission_files')).toEqual([])

        await remove(owner, 'forms', form.id)
        expect(await rows(owner, 'form_publications')).toEqual([])
    })
})
