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
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFailed, onTestFinished, test, vi } from 'vitest'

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

/**
 * Waits until `look` gives a value. `follow` calls it at each event, and gives the function that stops this. It has no
 * limit in time: a slow machine is not a lost event. A value that never comes ends the test at its own limit, and the
 * failure then shows `lastSeen`.
 */
function waitForValue<T>(
    look: () => T | undefined,
    follow: (onEvent: () => void) => () => void,
    lastSeen: () => string
) {
    return new Promise<T>((resolve, reject) => {
        let isWaiting = true
        const end = () => {
            isWaiting = false
            stop()
        }
        const onEvent = () => {
            if (!isWaiting) return
            try {
                const value = look()
                if (value === undefined) return
                end()
                resolve(value)
            } catch (error) {
                end()
                reject(error)
            }
        }
        const stop = follow(onEvent)
        onTestFailed(() => {
            if (!isWaiting) return
            end()
            throw new Error(lastSeen())
        })
        onEvent()
    })
}

/** The signals that a client gets from now on. */
async function signalsOf({ connection }: Client, name: string) {
    const signals: ChannelMessage[] = []
    let onSignal = () => {}
    await new Promise<void>((resolve, reject) => {
        const channel = connection.channel('core.personsChanged', null, {
            onMessage(message) {
                signals.push(message)
                onSignal()
            },
            onReady: resolve,
            onClose: reject,
        })
        onTestFinished(() => channel.close())
    })
    const follow = (onEvent: () => void) => {
        onSignal = onEvent
        return () => {
            onSignal = () => {}
        }
    }
    const waitForMoreThan = (count: number, change: string) =>
        waitForValue(
            () => (signals.length > count ? signals.length : undefined),
            follow,
            () =>
                `No signal came to the ${name} after the change "${change}". Signals before it: ${count}, now: ${signals.length}`
        )
    return { signals, waitForMoreThan }
}

/** The mails that the server did not send, the oldest first. A last line with no end is not complete yet. */
function capturedMails(): { to: string; link?: string }[] {
    const [file] = globSync('*/captured-mail.jsonl', { cwd: temporary })
    if (file === undefined) return []
    const lines = readFileSync(join(temporary, file), 'utf8').split('\n').slice(0, -1)
    return lines.map(line => JSON.parse(line))
}

// The test server has no event for a mail
const poll = (onEvent: () => void) => {
    const timer = setInterval(onEvent, 50)
    return () => clearInterval(timer)
}

/** Changes the email of a user as the user does it: with the link of a mail to the new address. */
async function changeEmail(user: SignedInClient, email: string) {
    await request(user.fetch, 'POST', '/api/auth/email/change/request', { email })
    const { link } = await waitForValue(
        () => capturedMails().find(({ to }) => to === email),
        poll,
        () =>
            `No mail came to ${email}. The mails went to: ${JSON.stringify(capturedMails().map(({ to }) => to))}`
    )
    const token = String(link).split('#token=')[1]
    await request(server.fetch, 'POST', '/api/auth/email/change/confirm', { token })
}

test('each change of a user gives a signal with no data to a member and to a guest', async () => {
    const heard = [await signalsOf(member, 'member'), await signalsOf(guest, 'guest')]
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
        const before = heard.map(({ signals }) => signals.length)
        await change()
        await Promise.all(
            heard.map(({ waitForMoreThan }, index) => waitForMoreThan(before[index] ?? 0, name))
        )
    }
    for (const { data, from } of heard.flatMap(({ signals }) => signals)) {
        expect({ data, from }).toEqual({ data: null, from: null })
    }
})

test('no client sends the signal', async () => {
    const { signals } = await signalsOf(guest, 'guest')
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
    expect(signals).toEqual([])
})
