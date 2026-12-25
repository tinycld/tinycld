// The size of the texts of a group. Each user but a guest loads the groups, and the audit log copies them.
import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// The server keeps its database here
const temporary = mkdtempSync(join(tmpdir(), 'tinycld-group-bounds-'))

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    vi.stubEnv('TMPDIR', temporary)
    server = await startCoreServer()
    vi.unstubAllEnvs()
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    rmSync(temporary, { recursive: true, force: true })
})

const LONGEST = 'x'.repeat(500)
const TOO_LONG = 'x'.repeat(501)

const refused = {
    code: 'rejected',
    reason: 'too_long',
    field: 'description',
    message: 'A description has at most 500 characters.',
}

const group = (description: string | null) => ({
    id: newId(),
    name: `Crew ${newId()}`,
    description,
})

const descriptionOf = async (id: string) =>
    (await rows(owner, 'user_groups')).find(row => row.id === id)?.description

test('a new group has a description of 500 characters at most, and the refusal names the field', async () => {
    const stored = await insert(owner, 'user_groups', group(LONGEST))
    expect(await descriptionOf(stored.id)).toBe(LONGEST)
    const long = group(TOO_LONG)
    await expect(insert(owner, 'user_groups', long)).rejects.toMatchObject(refused)
    expect(await descriptionOf(long.id)).toBeUndefined()
})

test('a change has the same limit, and an empty description and a null stay possible', async () => {
    const { id } = await insert(owner, 'user_groups', group('Field team'))
    const change = { description: TOO_LONG }
    await expect(update(owner, 'user_groups', id, change)).rejects.toMatchObject(refused)
    expect(await descriptionOf(id)).toBe('Field team')
    for (const description of ['', null, LONGEST]) {
        await update(owner, 'user_groups', id, { description })
        expect(await descriptionOf(id)).toBe(description)
    }
})

// `group-schema.test.ts` has the same two texts for the form
test('an emoji counts as one, as in the form', async () => {
    const emoji = '😀'.repeat(499)
    await insert(owner, 'user_groups', group(`${emoji}x`))
    await expect(insert(owner, 'user_groups', group(`${emoji}xx`))).rejects.toMatchObject(refused)
})

// The trigger of Ferrobase. Core has no check of its own, so this tells when the limit goes away.
test('a name has 100 characters at most', async () => {
    const named = (name: string) => ({ ...group(null), name })
    await insert(owner, 'user_groups', named('😀'.repeat(100)))
    await expect(insert(owner, 'user_groups', named('x'.repeat(101)))).rejects.toMatchObject({
        code: 'invalid_row',
    })
})

test('a long description that is stored already does not stop a new name', async () => {
    const { id } = await insert(owner, 'user_groups', group(null))
    const [path = ''] = globSync('*/db/data.sqlite', { cwd: temporary })
    // The server can write at this time, and with no `timeout` SQLite does not wait for the end of that write
    const database = new DatabaseSync(join(temporary, path), { timeout: 5_000 })
    try {
        database.prepare('UPDATE user_groups SET description = ? WHERE id = ?').run(TOO_LONG, id)
    } finally {
        database.close()
    }
    const name = `Renamed ${id}`
    await update(owner, 'user_groups', id, { name })
    expect((await rows(owner, 'user_groups')).find(row => row.id === id)).toMatchObject({
        name,
        description: TOO_LONG,
    })
    await expect(
        update(owner, 'user_groups', id, { description: `${TOO_LONG}x` })
    ).rejects.toMatchObject(refused)
})

test('an API token does not go around the limit', async () => {
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    const password = 'TestUser1234!'
    await auth.signIn('user@tinycld.org', password)
    await auth.reauth({ password })
    const { token } = await auth.createApiToken({
        name: 'Script',
        scopes: ['read', 'write'],
        expiresInDays: null,
    })
    const send = (row: Record<string, unknown>) =>
        fetch(`${server.url}/api/ferrobase/v1/records/write`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Idempotency-Key': newId(),
            },
            body: JSON.stringify({ ops: [{ op: 'insert', collection: 'user_groups', row }] }),
        })
    // The token may write a group, so the refusal below is the one of the limit
    expect((await send(group(LONGEST))).status).toBe(200)
    const answer = await send(group(TOO_LONG))
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(await answer.text()).toContain('too_long')
})
