import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChannelMessage } from '@ferrobase/client'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import {
    type Client,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

type Persons = Rpc['core.persons']['result']

// The server keeps its data here, with the mails that it does not send
const temporary = mkdtempSync(join(tmpdir(), 'tinycld-persons-'))

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: Client
let member: Client
let guest: Client

beforeAll(async () => {
    vi.stubEnv('TMPDIR', temporary)
    server = await startCoreServer()
    vi.unstubAllEnvs()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    rmSync(temporary, { recursive: true, force: true })
})

const personsFor = async ({ connection }: Client) =>
    (await connection.call('core.persons', null)) as Persons

const idsFor = async (caller: Client) => (await personsFor(caller)).map(({ id }) => id)

async function request(fetch: TestServer['fetch'], method: string, path: string, body?: object) {
    const answer = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

// No sign-in here: a new user is a change of `users` too
const changeUser = ({ id }: Client, method: 'PATCH' | 'DELETE', set?: object) =>
    request(owner.fetch, method, `/api/auth/admin/users/${id}`, set)

/** The rows of `users` as an owner reads them: with each email. */
async function accounts() {
    const all = await rows(owner, 'users')
    return new Map(all.map(row => [row.id, row]))
}

test('an owner, an admin and a member get the email of each person', async () => {
    const stored = await accounts()
    expect(stored.get(owner.id)?.email).toEqual(expect.stringContaining('@'))
    for (const caller of [owner, admin, member]) {
        const persons = await personsFor(caller)
        for (const user of [owner, admin, member, guest]) {
            expect(persons).toContainEqual({
                id: user.id,
                name: stored.get(user.id)?.name,
                email: stored.get(user.id)?.email,
                isGuest: user === guest,
            })
        }
    }
})

test('a guest gets the same persons with no email', async () => {
    const persons = await personsFor(guest)
    expect(persons.map(({ id }) => id)).toEqual(await idsFor(owner))
    expect(persons.filter(({ email }) => email !== null)).toEqual([])
})

test('a person has four fields and no other', async () => {
    for (const caller of [owner, member, guest]) {
        for (const person of await personsFor(caller)) {
            expect(Object.keys(person).sort()).toEqual(['email', 'id', 'isGuest', 'name'])
        }
    }
})

test('a user who is disabled is not in the list, and comes back', async () => {
    const user = await clients.signIn('member')
    const listed = async () => {
        const lists = await Promise.all([owner, member, guest].map(idsFor))
        return lists.map(ids => ids.includes(user.id))
    }
    expect(await listed()).toEqual([true, true, true])
    user.connection.close()
    await changeUser(user, 'PATCH', { disabled: true })
    expect(await listed()).toEqual([false, false, false])
    await changeUser(user, 'PATCH', { disabled: false })
    expect(await listed()).toEqual([true, true, true])
})

test('a user who is deleted is not in the list, and the row in users stays', async () => {
    const user = await clients.signIn('member')
    user.connection.close()
    await changeUser(user, 'DELETE')
    expect((await accounts()).get(user.id)).toMatchObject({ deleted: true })
    for (const caller of [owner, member, guest]) {
        expect(await idsFor(caller)).not.toContain(user.id)
    }
})

/** The signals that a client gets from now on. */
async function signalsOf({ connection }: Client) {
    const signals: ChannelMessage[] = []
    await new Promise<void>((resolve, reject) => {
        const channel = connection.channel('core.personsChanged', null, {
            onMessage: message => signals.push(message),
            onReady: resolve,
            onClose: reject,
        })
        onTestFinished(() => channel.close())
    })
    return signals
}

/** Changes the email of a user as the user does it: with the link of a mail to the new address. */
async function changeEmail(user: SignedInClient, email: string) {
    await request(user.fetch, 'POST', '/api/auth/email/change/request', { email })
    const token = await untilPasses(() => {
        const [file = ''] = globSync('*/captured-mail.jsonl', { cwd: temporary })
        const mails = readFileSync(join(temporary, file), 'utf8').trim().split('\n')
        const mail = mails.map(line => JSON.parse(line)).find(({ to }) => to === email)
        expect(mail).toBeDefined()
        return String(mail.link).split('#token=')[1]
    })
    await request(server.fetch, 'POST', '/api/auth/email/change/confirm', { token })
}

test('each change of a user gives a signal with no data to a member and to a guest', async () => {
    const heard = [await signalsOf(member), await signalsOf(guest)]
    let user: SignedInClient | undefined
    const changed = () => user ?? expect.fail('no user')
    const steps: [string, () => Promise<unknown>][] = [
        [
            'a new user',
            async () => {
                user = await clients.signIn('member')
            },
        ],
        ['the email', () => changeEmail(changed(), 'ann.new@example.test')],
        ['the name', () => changeUser(changed(), 'PATCH', { name: 'Ann' })],
        ['the role', () => changeUser(changed(), 'PATCH', { role: 'guest' })],
        ['disabled', () => changeUser(changed(), 'PATCH', { disabled: true })],
        ['deleted', () => changeUser(changed(), 'DELETE')],
    ]
    for (const [name, change] of steps) {
        const before = heard.map(signals => signals.length)
        await change()
        await untilPasses(() => {
            for (const [index, signals] of heard.entries()) {
                expect(signals.length, name).toBeGreaterThan(before[index] ?? 0)
            }
        })
    }
    for (const { data, from } of heard.flat()) {
        expect({ data, from }).toEqual({ data: null, from: null })
    }
})

// A hook that runs again for one change also gives a signal with no change of the list
test('a second signal gives the same list', async () => {
    const user = await clients.signIn('member')
    await server.hooks.settled()
    const before = await personsFor(member)
    const signals = await signalsOf(member)
    // The list does not tell an admin from a member
    for (const role of ['admin', 'member']) {
        const count = signals.length
        await changeUser(user, 'PATCH', { role })
        await untilPasses(() => expect(signals.length, role).toBeGreaterThan(count))
        expect(await personsFor(member)).toEqual(before)
    }
})

test('no client sends the signal', async () => {
    const heard = await signalsOf(guest)
    const refused = await new Promise(resolve => {
        const channel = owner.connection.channel('core.personsChanged', null, {
            onMessage() {},
            onReady: () => void channel.publish(null),
            onPublishError: resolve,
            onClose: resolve,
        })
        onTestFinished(() => channel.close())
    })
    expect(refused).toMatchObject({ code: 'not_allowed' })
    expect(heard).toEqual([])
})
