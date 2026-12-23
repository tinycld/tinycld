import { connect, newId, type Row } from '@ferrobase/client'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

type StoredRow = Row & { id: string }

interface World {
    server: TestServer
    as: Record<'owner' | 'admin' | 'member' | 'guest', SignedInClient>
    seeded: {
        form: StoredRow
        publication: StoredRow
        /** The answer with two files, and one of them */
        submission: StoredRow
        file: StoredRow
        submissions: StoredRow[]
        files: StoredRow[]
    }
    stop: () => Promise<void>
}

/** The server with the rows of `test-forms`, which no client can write, and one user of each role. */
async function startWorld(): Promise<World> {
    const server = await startCoreServer('test-forms')
    const clients = testClients(server)
    const stop = async () => {
        clients.close()
        await server.stop()
    }
    try {
        const as = {
            owner: await clients.signIn('owner'),
            admin: await clients.signIn('admin'),
            member: await clients.signIn('member'),
            guest: await clients.signIn('guest'),
        }
        return { server, as, seeded: await seededRows(as.owner), stop }
    } catch (error) {
        // No test gets the world, so nothing else would stop the server
        await stop()
        throw error
    }
}

async function seededRows(client: Client): Promise<World['seeded']> {
    const all = async (address: string, count: number) => {
        const found = (await rows(client, address)) as StoredRow[]
        expect(found, address).toHaveLength(count)
        return found
    }
    const [form] = (await all('core/forms', 1)) as [StoredRow]
    const [publication] = (await all('core/form_publications', 1)) as [StoredRow]
    const submissions = await all('core/form_submissions', 2)
    const files = await all('core/form_submission_files', 3)
    const submission = submissions.find(row => row.client_id === 'seed-client-1') as StoredRow
    const file = files.find(row => row.submission === submission.id) as StoredRow
    return { form, publication, submission, file, submissions, files }
}

const newForm = () => ({
    id: newId(),
    host: 'core:web_form',
    name: 'Order',
    slug: `order-${newId().toLowerCase()}`,
    // As the server stores it: with each part that the schema fills
    definition: {
        version: 1,
        pages: [{ key: 'main', title: 'Order' }],
        fields: [],
        rules: [],
        defaults: {},
        submit: { required: [] },
    },
    is_default: false,
    archived: false,
    position: 1,
})

// With no token: the server makes it
const newPublication = (form: string) => ({
    id: newId(),
    form,
    enabled: false,
    allowed_domains: '',
    require_pow: false,
    confirmation: 'Thank you.',
    retention_days: 90,
    max_upload_mb: 25,
})

const newSubmission = ({ seeded }: World) => ({
    id: newId(),
    form: seeded.form.id,
    publication: seeded.publication.id,
    answers: { message: 'Hello' },
    client_id: newId(),
    created: Date.now(),
})

/** A row with an upload of its own: without one, the server could refuse it for its file and not for the rule. */
async function newFileRow({ seeded }: World, client: SignedInClient) {
    const answer = await client.fetch('/api/files', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'note.txt' },
        body: 'a note',
    })
    expect(answer.ok, `upload: ${answer.status}`).toBe(true)
    const { id } = await answer.json()
    return {
        id: newId(),
        submission: seeded.submission.id,
        field: 'attachment',
        file: String(id),
        size: 6,
        name: 'note.txt',
    }
}

const signedOut = { code: 'signed_out' }

test('a seed gives a publication its own token', () => {
    expect(world.seeded.publication.token).toBe('TestFormPublicationToken00000001')
})

let world: World
/** A connection with no valid session. */
let nobody: Client

beforeAll(async () => {
    world = await startWorld()
    const connection = connect({ url: syncUrl(world.server), auth: () => 'no-session' })
    nobody = { id: '', connection }
})

afterAll(async () => {
    nobody?.connection.close()
    await world?.stop()
})

describe.each(['owner', 'admin'] as const)('an %s', role => {
    test('creates, reads, updates and deletes a form', async () => {
        const client = world.as[role]
        const form = newForm()
        await insert(client, 'core/forms', form)
        await update(client, 'core/forms', form.id, { name: 'Renamed' })
        expect(await rows(client, 'core/forms')).toContainEqual(
            expect.objectContaining({ ...form, name: 'Renamed' })
        )
        await remove(client, 'core/forms', form.id)
        expect(await rows(client, 'core/forms')).not.toContainEqual(
            expect.objectContaining({ id: form.id })
        )
    })

    test('creates, reads, updates and deletes a publication', async () => {
        const client = world.as[role]
        const form = newForm()
        await insert(client, 'core/forms', form)
        const publication = newPublication(form.id)
        await insert(client, 'core/form_publications', publication)
        await update(client, 'core/form_publications', publication.id, { enabled: true })
        expect(await rows(client, 'core/form_publications')).toContainEqual(
            expect.objectContaining({ ...publication, enabled: true })
        )
        await remove(client, 'core/form_publications', publication.id)
        expect(await rows(client, 'core/form_publications')).not.toContainEqual(
            expect.objectContaining({ id: publication.id })
        )
    })

    test('reads each answer and file, and creates and updates neither', async () => {
        const client = world.as[role]
        const { submission, file, submissions, files } = world.seeded
        expect(await rows(client, 'core/form_submissions')).toEqual(submissions)
        expect(await rows(client, 'core/form_submission_files')).toEqual(files)
        await expect(
            insert(client, 'core/form_submissions', newSubmission(world))
        ).rejects.toMatchObject(denied)
        await expect(
            insert(client, 'core/form_submission_files', await newFileRow(world, client))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'core/form_submissions', submission.id, { answers: {} })
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'core/form_submission_files', file.id, { name: 'other' })
        ).rejects.toMatchObject(denied)
    })
})

describe.each(['member', 'guest'] as const)('a %s', role => {
    test('reads each form, and creates, updates and deletes none', async () => {
        const client = world.as[role]
        const { form } = world.seeded
        expect(await rows(client, 'core/forms')).toEqual(await rows(world.as.owner, 'core/forms'))
        expect(await rows(client, 'core/forms')).toContainEqual(form)
        await expect(insert(client, 'core/forms', newForm())).rejects.toMatchObject(denied)
        await expect(update(client, 'core/forms', form.id, { name: 'x' })).rejects.toMatchObject(
            denied
        )
        await expect(remove(client, 'core/forms', form.id)).rejects.toMatchObject(denied)
    })

    test('reads, creates, updates and deletes no publication', async () => {
        const client = world.as[role]
        const { publication } = world.seeded
        expect(await rows(client, 'core/form_publications')).toEqual([])
        // A form with no publication, so that only the rule can refuse the row
        const form = newForm()
        await insert(world.as.owner, 'core/forms', form)
        await expect(
            insert(client, 'core/form_publications', newPublication(form.id))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'core/form_publications', publication.id, { enabled: false })
        ).rejects.toMatchObject(unseen)
        await expect(
            remove(client, 'core/form_publications', publication.id)
        ).rejects.toMatchObject(unseen)
    })

    test('reads, creates, updates and deletes no answer and no file', async () => {
        const client = world.as[role]
        const { submission, file } = world.seeded
        expect(await rows(client, 'core/form_submissions')).toEqual([])
        expect(await rows(client, 'core/form_submission_files')).toEqual([])
        await expect(
            insert(client, 'core/form_submissions', newSubmission(world))
        ).rejects.toMatchObject(denied)
        await expect(
            insert(client, 'core/form_submission_files', await newFileRow(world, client))
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'core/form_submissions', submission.id, { answers: {} })
        ).rejects.toMatchObject(unseen)
        await expect(
            update(client, 'core/form_submission_files', file.id, { name: 'other' })
        ).rejects.toMatchObject(unseen)
        await expect(remove(client, 'core/form_submissions', submission.id)).rejects.toMatchObject(
            unseen
        )
        await expect(remove(client, 'core/form_submission_files', file.id)).rejects.toMatchObject(
            unseen
        )
    })
})

test('a connection with no session reads and writes nothing', async () => {
    const { form, publication, submission, file } = world.seeded
    const cases: [string, StoredRow, StoredRow, Row][] = [
        ['core/forms', form, newForm(), { name: 'x' }],
        ['core/form_publications', publication, newPublication(form.id), { enabled: false }],
        ['core/form_submissions', submission, newSubmission(world), { answers: {} }],
        [
            'core/form_submission_files',
            file,
            await newFileRow(world, world.as.owner),
            { name: 'other' },
        ],
    ]
    for (const [address, found, row, change] of cases) {
        await expect(rows(nobody, address)).rejects.toMatchObject(signedOut)
        await expect(insert(nobody, address, row)).rejects.toMatchObject(signedOut)
        await expect(update(nobody, address, found.id, change)).rejects.toMatchObject(signedOut)
        await expect(remove(nobody, address, found.id)).rejects.toMatchObject(signedOut)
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
        const second = submissions.find(row => row.id !== submission.id) as StoredRow
        const [byOwner, byAdmin] = files.filter(row => row.submission === submission.id) as [
            StoredRow,
            StoredRow,
        ]
        const ofSecond = files.filter(row => row.submission === second.id)

        // The default form is not deleted, so another form takes its place
        await insert(owner, 'core/forms', { ...newForm(), is_default: true })

        // A form and a publication stay while they have an answer
        await expect(remove(owner, 'core/forms', form.id)).rejects.toMatchObject({
            code: 'rejected',
            reason: 'form_in_use',
        })
        await expect(remove(owner, 'core/form_publications', publication.id)).rejects.toMatchObject(
            { code: 'rejected', reason: 'publication_has_submissions' }
        )

        await remove(owner, 'core/form_submission_files', byOwner.id)
        await remove(admin, 'core/form_submission_files', byAdmin.id)
        expect(await rows(owner, 'core/form_submission_files')).toEqual(ofSecond)
        await remove(owner, 'core/form_submissions', submission.id)
        expect(await rows(owner, 'core/form_submissions')).toEqual([second])

        // This answer still has its file: the file goes with it
        expect(ofSecond).toHaveLength(1)
        await remove(admin, 'core/form_submissions', second.id)
        expect(await rows(owner, 'core/form_submissions')).toEqual([])
        expect(await rows(owner, 'core/form_submission_files')).toEqual([])

        await remove(owner, 'core/forms', form.id)
        expect(await rows(owner, 'core/form_publications')).toEqual([])
    })
})
