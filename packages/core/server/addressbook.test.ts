import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

describe('the registry', () => {
    type Registry = typeof import('@tinycld/core/server/addressbook') &
        typeof import('@tinycld/core/server/internal/addressbook/entries')
    let registry: Registry
    const warn = vi.fn()
    // The read that fails in a wrong place
    const checkPlace = vi.fn(async () => {})

    // The list is made one time for each start of the server code
    beforeEach(async () => {
        vi.resetModules()
        warn.mockReset()
        checkPlace.mockReset()
        registry = {
            ...(await import('@tinycld/core/server/addressbook')),
            ...(await import('@tinycld/core/server/internal/addressbook/entries')),
        }
        registry.setAddressCore({ log: { warn }, checkPlace })
    })

    const answers = (answer: boolean) => vi.fn(async () => answer)
    const fails = () =>
        vi.fn(async (_userId: string, email: string): Promise<boolean> => {
            throw Object.assign(new TypeError(`no row for ${email}`), { code: 'busy' })
        })

    const failure = (code: string) => Object.assign(new Error('refused'), { code })
    const ask = (email = 'ada@example.com') => registry.isKnownAddress('user-1', email)

    test('a wrong place throws, also with no package and with no address', async () => {
        checkPlace.mockRejectedValue(failure('unavailable_here'))
        await expect(ask()).rejects.toMatchObject({ code: 'unavailable_here' })
        await expect(ask('')).rejects.toMatchObject({ code: 'unavailable_here' })
    })

    test('the `unavailable_here` of a lookup is thrown again', async () => {
        registry.provideAddressLookup('widgets', async () => {
            throw failure('unavailable_here')
        })
        await expect(ask()).rejects.toMatchObject({ code: 'unavailable_here' })
    })

    test('another failure of the read of core gives null and one log line', async () => {
        const lookup = answers(true)
        registry.provideAddressLookup('widgets', lookup)
        checkPlace.mockRejectedValue(failure('server_busy'))
        await expect(ask()).resolves.toBeNull()
        expect(warn).toHaveBeenCalledExactlyOnceWith('addressbook.lookup', expect.any(String), {
            package: 'core',
            error: 'Error',
            code: 'server_busy',
        })
        expect(lookup).not.toHaveBeenCalled()
    })

    test('a provide after the first read is refused', async () => {
        await ask()
        expect(() => registry.provideAddressLookup('widgets', answers(true))).toThrow(
            'widgets: give the lookup while the server code loads'
        )
    })

    test('with no package the answer is null', async () => {
        await expect(registry.isKnownAddress('user-1', 'ada@example.com')).resolves.toBeNull()
        expect(warn).not.toHaveBeenCalled()
    })

    test('an empty address gives null', async () => {
        const lookup = answers(true)
        registry.provideAddressLookup('widgets', lookup)
        await expect(registry.isKnownAddress('user-1', ' \t ')).resolves.toBeNull()
        expect(lookup).not.toHaveBeenCalled()
    })

    test('the lookup gets a lower case address', async () => {
        const lookup = answers(true)
        registry.provideAddressLookup('widgets', lookup)
        await expect(registry.isKnownAddress('user-1', '  Ada@Example.COM ')).resolves.toBe(true)
        expect(lookup).toHaveBeenCalledExactlyOnceWith('user-1', 'ada@example.com')
    })

    test('a lookup that throws gives null and one log line with no address', async () => {
        registry.provideAddressLookup('widgets', fails())
        await expect(registry.isKnownAddress('user-1', 'ada@example.com')).resolves.toBeNull()
        expect(warn).toHaveBeenCalledExactlyOnceWith('addressbook.lookup', expect.any(String), {
            package: 'widgets',
            error: 'TypeError',
            code: 'busy',
        })
        expect(JSON.stringify(warn.mock.calls)).not.toContain('ada')
    })

    test('a second call of one package stops the load', () => {
        registry.provideAddressLookup('widgets', answers(true))
        expect(() => registry.provideAddressLookup('widgets', answers(false))).toThrow(
            'widgets is registered'
        )
    })

    test.each([
        ['each address book says no', [answers(false), answers(false)], false],
        ['one address book has it', [answers(false), answers(true)], true],
        ['one has it and one fails', [fails(), answers(true)], true],
        // "No" would be a guess: the address can be in the book that failed
        ['one says no and one fails', [answers(false), fails()], null],
    ])('with two packages, %s', async (_case, [first, second], expected) => {
        if (first) registry.provideAddressLookup('widgets', first)
        if (second) registry.provideAddressLookup('sprockets', second)
        await expect(registry.isKnownAddress('user-1', 'ada@example.com')).resolves.toBe(expected)
    })
})

// A lookup reads with the `db` of its package, and another package asks. Only a server can show where that works.

const manifestOf = (name: string) => `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: '${name}',
    version: '1.0.0',
    description: 'Address test',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    server: 'server/index.ts',
})
`

const schemaOf = (collectionName: string) => `
import { collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
const isMine = row => eq(row.owner, user.id)
export default defineSchema({
    ${collectionName}: collection({
        fields: {
            email: text({ required: true }),
            answer: text(),
            owner: relation('users', { required: true, onDelete: 'cascade' }),
        },
        rules: { read: isMine, create: isMine },
    }),
})
`

// `widgets` keeps the address book
const BOOK = `
import { db } from 'ferrobase:server'
import { provideAddressLookup } from '@tinycld/core/server/addressbook/registry'

provideAddressLookup('widgets', async (userId, email) => {
    const found = await db.find('widgets/entries', {
        where: { owner: { _eq: userId }, email: { _eq: email } },
        limit: 1,
        fields: ['id'],
    })
    return found.length > 0
})
`

// `gadgets` asks, from each kind of place
const ASKER = `
import { db, hooks, jobs, log, routes, rpc } from 'ferrobase:server'
import { isKnownAddress } from '@tinycld/core/server/addressbook'

const textOf = async (userId, email) => {
    try {
        return String(await isKnownAddress(userId, email))
    } catch (error) {
        return 'threw ' + error.code
    }
}

// The rows with a colon are answers: they must not ask again
const isAnswer = record => String(record.answer).includes(':')

// A guard and a beforeCommit hook cannot set a field, so they write the answer in the log
const logAnswer = async (place, record) => {
    if (!record.email.startsWith(place + '@')) return
    log.warn('asker.place', 'asked', { place, answer: await textOf(record.owner, record.email) })
}

hooks.guard('gadgets/questions', 'create', async ({ values }) => logAnswer('guard', values))
hooks.beforeCommit('gadgets/questions', async ({ changes }) => {
    for (const change of changes) await logAnswer('commit', change.record)
})
hooks.before('gadgets/questions', 'create', async ({ record }) => {
    if (!isAnswer(record)) record.answer = await textOf(record.owner, record.email)
})
hooks.after('gadgets/questions', 'create', async ({ record }) => {
    if (isAnswer(record)) return
    const answer = await textOf(record.owner, record.email)
    await db.create('gadgets/questions', { email: record.email, owner: record.owner, answer: 'after:' + answer })
    await jobs.enqueue('ask', { email: record.email, owner: record.owner })
})
jobs.define('ask', async ({ payload }) => {
    const answer = await textOf(payload.owner, payload.email)
    await db.create('gadgets/questions', { ...payload, answer: 'job:' + answer })
})
routes.get('/ask/:email', async (_request, ctx) =>
    new Response(await textOf(ctx.user.id, decodeURIComponent(ctx.params.email)))
)
rpc.define('gadgets.ask', async ({ email }, ctx) => textOf(ctx.user.id, email))
`

function addPackage(app: ScratchApp, name: string, collectionName: string, server: string): void {
    const directory = join(app.dir, 'packages', name)
    mkdirSync(join(directory, 'server'), { recursive: true })
    writeFileSync(join(directory, 'manifest.ts'), manifestOf(name))
    writeFileSync(join(directory, 'schema.ts'), schemaOf(collectionName))
    writeFileSync(join(directory, 'server/index.ts'), server)
    app.run(['migrate', 'generate', '--package', name, '--name', 'init'])
}

describe.each([
    { books: 'with an address book', hasBook: true, known: 'true' },
    { books: 'with no address book', hasBook: false, known: 'null' },
])('in a server $books', ({ hasBook, known }) => {
    let app: ScratchApp
    let server: TestServer
    let directory: string
    let member: SignedInClient

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-addressbook-'))
        app = makeScratchApp({})
        addPage(app)
        if (hasBook) addPackage(app, 'widgets', 'entries', BOOK)
        addPackage(app, 'gadgets', 'questions', ASKER)
        server = await startWithLog(directory, binary =>
            startServer({ app: app.dir, env: 'test', binary })
        )
        member = await testClients(server).signIn('member')
        if (!hasBook) return
        await insert(member, 'widgets/entries', {
            id: newId(),
            email: 'ada@example.com',
            answer: '',
            owner: member.id,
        })
    })

    afterAll(async () => {
        await server?.stop()
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    })

    const ask = async (email: string) => {
        const response = await member.fetch(`/api/gadgets/ask/${encodeURIComponent(email)}`)
        return response.text()
    }

    test('a job and an `after` hook of another package get the answer', async () => {
        await insert(member, 'gadgets/questions', {
            id: newId(),
            email: 'Ada@Example.com',
            owner: member.id,
        })
        await untilPasses(async () => {
            const answers = (await rows(member, 'gadgets/questions')).map(row => row.answer)
            expect(answers).toEqual(expect.arrayContaining([`after:${known}`, `job:${known}`]))
        })
    })

    // The `db` of a module is not there in these places. A change here changes the recipe and the comments.
    test('a route and a function throw', async () => {
        await expect(ask('ada@example.com')).resolves.toBe('threw unavailable_here')
        await expect(
            member.connection.call('gadgets.ask', { email: 'ada@example.com' })
        ).resolves.toBe('threw unavailable_here')
    })

    test('a `before` hook throws', async () => {
        const email = 'before@example.com'
        const id = newId()
        await insert(member, 'gadgets/questions', { id, email, owner: member.id })
        const all = await rows(member, 'gadgets/questions')
        expect(all.find(row => row.id === id)?.answer).toBe('threw unavailable_here')
    })

    test.each(['guard', 'commit'])('a hook that sets no field throws: %s', async place => {
        const email = `${place}@example.com`
        await insert(member, 'gadgets/questions', { id: newId(), email, owner: member.id })
        await untilPasses(async () => {
            const lines = linesOf(directory, 'asker.place', place)
            expect(lines.join('\n')).toContain('threw unavailable_here')
        })
    })
})
