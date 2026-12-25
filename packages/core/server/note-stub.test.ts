import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeFixtureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The server of the package `tests/fixtures/packages/notestub`, as it is written

const NOTES = 'notestub/notes'
const COMMENTS = 'notestub/comments'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeFixtureApp('notestub')
    addPage(app)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const noteOf = ({ id }: SignedInClient, title: string) => ({ id: newId(), title, owner: id })

/** What the delete of `user` would do. Nothing changes. */
async function askRemoval({ id }: SignedInClient, options: Record<string, string> = {}) {
    const query = new URLSearchParams({ ...options, dryRun: 'true' })
    const response = await owner.fetch(`/api/auth/admin/users/${id}?${query}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    return { status: response.status, body: await response.json() }
}

test('a title has at most 200 characters, in a new note and in a changed one', async () => {
    const member = await clients.signIn('member')
    const longest = noteOf(member, 'a'.repeat(200))
    await insert(member, NOTES, longest)
    const refusal = { code: 'rejected', reason: 'title_too_long', field: 'title' }
    const tooLong = 'a'.repeat(201)
    await expect(insert(member, NOTES, noteOf(member, tooLong))).rejects.toMatchObject(refusal)
    await expect(update(member, NOTES, longest.id, { title: tooLong })).rejects.toMatchObject(
        refusal
    )
    const stored = await rows(member, NOTES)
    expect(stored.map(({ title }) => title)).toEqual([longest.title])
})

test('a note never stays with a guest: the manager who removes the leaver gets it', async () => {
    const [leaver, guest] = [await clients.signIn('member'), await clients.signIn('member')]
    const [work, earlier] = [noteOf(leaver, 'Work'), noteOf(guest, 'Of an earlier time')]
    await insert(leaver, NOTES, work)
    await insert(guest, NOTES, earlier)
    const change = { role: 'guest' }
    const patched = await owner.fetch(`/api/auth/admin/users/${guest.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(change),
    })
    expect(patched.status, await patched.text()).toBe(200)

    const removed = await owner.fetch(`/api/auth/admin/users/${leaver.id}?transferTo=${guest.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    expect(removed.status, await removed.clone().text()).toBe(200)
    expect(await removed.json()).toMatchObject({
        packages: { notestub: { notesGivenToYou: 2 } },
    })
    for (const { id } of [work, earlier]) {
        await update(owner, NOTES, id, { title: 'Kept' })
    }
    const kept = (await rows(owner, NOTES)).filter(({ title }) => title === 'Kept')
    expect(kept.map(row => row.owner)).toEqual([owner.id, owner.id])
})

test('a comment has a text that is not too long, and only its author changes it', async () => {
    const [author, other] = [await clients.signIn('member'), await clients.signIn('member')]
    const note = await insert(author, NOTES, noteOf(author, 'Plan'))
    const comment = {
        id: newId(),
        note: note.id,
        place: 'title',
        body: 'Hello',
        author: author.id,
        created_at: Date.now(),
    }
    await insert(author, COMMENTS, comment)
    const tooLong = 'a'.repeat(4001)
    const refusal = { code: 'rejected', reason: 'bad_comment', field: 'body' }
    await expect(
        insert(author, COMMENTS, { ...comment, id: newId(), body: tooLong })
    ).rejects.toMatchObject(refusal)
    await expect(update(author, COMMENTS, comment.id, { body: tooLong })).rejects.toMatchObject(
        refusal
    )
    await expect(update(other, COMMENTS, comment.id, { body: 'Mine' })).rejects.toMatchObject({
        code: 'rejected',
        reason: 'not_yours',
    })
    await expect(
        update(other, COMMENTS, comment.id, { author: other.id, body: 'Mine' })
    ).rejects.toMatchObject({ code: 'rejected', reason: 'not_changeable', field: 'author' })
    await update(other, COMMENTS, comment.id, { resolved_at: Date.now() })
    const stored = (await rows(author, COMMENTS)).find(({ id }) => id === comment.id)
    expect(stored).toMatchObject({ body: 'Hello', resolved_at: expect.any(Number) })
})

test('the count of a removal has only the keys of the leaver, and a key needs a new owner', async () => {
    const [leaver, other] = [await clients.signIn('member'), await clients.signIn('member')]
    for (const title of ['The only key', 'The only key', 'A bolt']) {
        await insert(leaver, NOTES, noteOf(leaver, title))
    }
    await insert(other, NOTES, noteOf(other, 'The only key'))
    expect(await askRemoval(leaver, { transferTo: other.id })).toMatchObject({
        status: 200,
        body: { packages: { notestub: { keysHandedOver: 2, draftsClosed: 0 } } },
    })
    expect(await askRemoval(leaver)).toMatchObject({
        status: 409,
        body: { error: { code: 'offboard_refused', detail: { reason: 'only_key' } } },
    })
})
