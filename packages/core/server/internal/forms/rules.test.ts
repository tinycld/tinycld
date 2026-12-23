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
    seeded: Record<'form' | 'publication' | 'submission' | 'file', Row>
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
    const signIn = async (role: string): Promise<Client> => {
        const user = await server.signIn({ role })
        return { connection: await connectAs(server, user), fetch: user.fetch }
    }
    const as = {
        owner: await signIn('owner'),
        admin: await signIn('admin'),
        member: await signIn('member'),
        guest: await signIn('guest'),
    }
    const only = async (name: Name) => {
        const found = await rows(as.owner, name)
        expect(found).toHaveLength(1)
        return found[0] as Row
    }
    const seeded = {
        form: await only('forms'),
        publication: await only('form_publications'),
        submission: await only('form_submissions'),
        file: await only('form_submission_files'),
    }
    const stop = async () => {
        for (const { connection } of Object.values(as)) connection.close()
        await server.stop()
    }
    return { server, as, seeded, stop }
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

    test('reads an answer and its file, and creates and updates neither', async () => {
        const client = world.as[role]
        const { submission, file } = world.seeded
        expect(await rows(client, 'form_submissions')).toEqual([submission])
        expect(await rows(client, 'form_submission_files')).toEqual([file])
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

describe.each(['owner', 'admin'] as const)('the delete of an answer by an %s', role => {
    let own: World

    beforeAll(async () => {
        own = await startWorld()
    })

    afterAll(async () => {
        await own?.stop()
    })

    test('deletes the file, then the answer', async () => {
        const client = own.as[role]
        await remove(client, 'form_submission_files', own.seeded.file.id)
        expect(await rows(client, 'form_submission_files')).toEqual([])
        await remove(client, 'form_submissions', own.seeded.submission.id)
        expect(await rows(client, 'form_submissions')).toEqual([])
    })
})

describe('a form with an answer', () => {
    let own: World

    beforeAll(async () => {
        own = await startWorld()
    })

    afterAll(async () => {
        await own?.stop()
    })

    test('stays until its answers are gone, and an answer takes its files along', async () => {
        const { owner } = own.as
        const { form, publication, submission } = own.seeded
        await expect(remove(owner, 'forms', form.id)).rejects.toMatchObject({ code: 'conflict' })
        await expect(remove(owner, 'form_publications', publication.id)).rejects.toMatchObject({
            code: 'conflict',
        })
        await remove(owner, 'form_submissions', submission.id)
        expect(await rows(owner, 'form_submission_files')).toEqual([])
        await remove(owner, 'forms', form.id)
        expect(await rows(owner, 'form_publications')).toEqual([])
    })
})
