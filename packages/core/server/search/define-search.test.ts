import type * as ferrobase from 'ferrobase:server'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    defineSearch,
    type RunSearch,
    type SearchServer,
} from '@tinycld/core/server/search/define-search'
import {
    type SearchAnswer,
    type SourceRow,
    searchAnswerSchema,
} from '@tinycld/core/shared/lib/search/types'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test, vi } from 'vitest'

const row = (id: string): SourceRow => ({ id, title: `Title ${id}`, at: null })

class Rejection extends Error {
    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
    }
}

/** Defines the search of `widgets` with objects that only keep what they get. */
function define(run: RunSearch) {
    const defined = vi.fn<SearchServer['rpc']['define']>()
    const error = vi.fn<SearchServer['log']['error']>()
    const reject = (reason: string, message: string) => new Rejection(reason, message)
    defineSearch({ rpc: { define: defined }, log: { error }, reject }, 'widgets', run)
    const [call] = defined.mock.calls
    if (!call) throw new Error('no function was defined')
    const [name, handler, options] = call
    const user = { id: 'user-1', role: 'member' }
    const db = {} as ferrobase.Db
    const context = { user, db, admin: { db: {} as ferrobase.Db }, call: { id: 'call-1' } }
    return { name, options, error, user, db, search: (args: unknown) => handler(args, context) }
}

const request = { include: ['plan'], exclude: [], limit: 2 }
const badSearch = {
    reason: 'bad_search',
    message: 'This search is not valid. Use 1 to 16 short words.',
}

test('the objects of `ferrobase:server` fit', () => {
    expectTypeOf<Pick<typeof ferrobase, 'rpc' | 'log' | 'reject'>>().toExtend<SearchServer>()
})

describe('the function', () => {
    test('has the name of the package and only the right to read', () => {
        const { name, options } = define(async () => [])
        expect(name).toBe('widgets.search')
        expect(options).toEqual({ scope: 'read' })
    })

    test('gives `run` the database of the caller and the user, and no full authority', async () => {
        const run = vi.fn<RunSearch>(async () => [])
        const { search, user, db } = define(run)
        await search(request)
        expect(run).toHaveBeenCalledExactlyOnceWith(request, { user, db })
        expect(run.mock.calls[0]?.[1].db).toBe(db)
    })

    test('gives `run` the terms as `searchText` writes them', async () => {
        const run = vi.fn<RunSearch>(async () => [])
        await define(run).search({ include: [' say "hi" ', '-plan', '"'], exclude: ['-a', ' '] })
        expect(run.mock.calls[0]?.[0]).toEqual({
            include: ['say hi', 'plan'],
            exclude: ['a'],
            limit: 20,
        })
    })

    test.each([
        ['an excluded term alone', { include: [], exclude: ['draft'] }],
        ['a term with nothing in it', { include: ['"', ' '], exclude: [] }],
    ])('gives no rows for %s, and does not call `run`', async (_case, args) => {
        const run = vi.fn<RunSearch>(async () => [row('1')])
        expect(await define(run).search(args)).toEqual({ rows: [], more: false })
        expect(run).not.toHaveBeenCalled()
    })
})

describe('the request', () => {
    const terms = (count: number, term = 'a') => Array.from({ length: count }, () => term)

    test.each([
        ['nothing', null],
        ['no object', 'plan'],
        ['no `exclude`', { include: ['plan'] }],
        ['a term that is no text', { include: [1], exclude: [] }],
        ['no term', { include: [], exclude: [] }],
        ['17 terms', { include: terms(9), exclude: terms(8) }],
        ['a text of 257 bytes', { include: ['a'.repeat(257)], exclude: [] }],
        [
            'a text of 257 bytes in fewer characters',
            { include: [`a${'é'.repeat(128)}`], exclude: [] },
        ],
        ['a long text that has only white space', { include: ['a', ' '.repeat(257)], exclude: [] }],
        // The quotes, the hyphen and the spaces are in the limit of the engine too
        [
            'terms whose search text is too long',
            { include: terms(2, 'a'.repeat(127)), exclude: [] },
        ],
        ['the limit 0', { ...request, limit: 0 }],
        ['the limit 101', { ...request, limit: 101 }],
        ['a limit with a part', { ...request, limit: 1.5 }],
        ['a limit that is no number', { ...request, limit: '5' }],
    ])('is refused with %s', async (_case, args) => {
        const run = vi.fn<RunSearch>(async () => [])
        const { search, error } = define(run)
        await expect(search(args)).rejects.toMatchObject(badSearch)
        expect(run).not.toHaveBeenCalled()
        // A user can cause it as often as they want
        expect(error).not.toHaveBeenCalled()
    })

    test.each([
        ['16 terms', { include: terms(8), exclude: terms(8), limit: 1 }],
        ['a text of 256 bytes', { include: ['é'.repeat(128)], exclude: [], limit: 100 }],
    ])('can have %s', async (_case, args) => {
        const run = vi.fn<RunSearch>(async () => [])
        await define(run).search(args)
        expect(run.mock.calls[0]?.[0]).toEqual(args)
    })
})

describe('the answer', () => {
    test.each([
        ['fewer rows than the limit', 1, 1, false],
        ['as many rows as the limit', 2, 2, false],
        ['one row more', 3, 2, true],
        ['many more', 50, 2, true],
    ])('of %s', async (_case, found, given, more) => {
        const rows = Array.from({ length: found }, (_, index) => row(String(index)))
        const answer = await define(async () => rows).search(request)
        expect(answer).toEqual({ rows: rows.slice(0, given), more })
        expect(searchAnswerSchema.parse(answer)).toEqual(answer)
    })

    test('has only the keys of a row, so it cannot name another package', async () => {
        const found = { ...row('1'), fields: { folder: 'a' }, package: 'gadgets', secret: 'x' }
        const answer = await define(async () => [found]).search(request)
        expect(answer).toEqual({ rows: [{ ...row('1'), fields: { folder: 'a' } }], more: false })
    })
})

describe('a failure', () => {
    test('of `run` is in the log without the text of the user, and the caller gets no content', async () => {
        const { search, error } = define(async ({ include }) => {
            throw Object.assign(new TypeError(`no match for ${include}`), { code: 'busy' })
        })
        const failure = await search({ ...request, include: ['hidden words'] }).catch(e => e)
        expect(failure).toBeInstanceOf(Rejection)
        expect(failure).toMatchObject({ reason: 'search_failed' })
        expect(error).toHaveBeenCalledExactlyOnceWith('search', expect.any(String), {
            package: 'widgets',
            error: 'TypeError',
            code: 'busy',
        })
        expect(`${failure} ${failure.cause}`).not.toContain('hidden')
    })

    test('is not a text that finds too much: the user can correct it, so the log has no line', async () => {
        const { search, error } = define(async () => {
            throw Object.assign(new Error('hidden'), { code: 'too_many_rows' })
        })
        await expect(search(request)).rejects.toMatchObject({
            reason: 'too_many_matches',
            message: 'This search finds too much. Use more words, or rarer words.',
        })
        expect(error).not.toHaveBeenCalled()
    })

    test('of `run` that throws before it waits is the same', async () => {
        const { search, error } = define(() => {
            throw new Error('hidden')
        })
        await expect(search(request)).rejects.toMatchObject({ reason: 'search_failed' })
        expect(error).toHaveBeenCalledOnce()
    })

    test('also a malformed row is one, and the log has its place and no value', async () => {
        const wrong = { ...row('1'), title: { hidden: 'words' }, fields: { hidden: ['words'] } }
        const rows = [row('0'), wrong] as unknown as SourceRow[]
        const { search, error } = define(async () => rows)
        await expect(search(request)).rejects.toMatchObject({ reason: 'search_failed' })
        expect(error).toHaveBeenCalledExactlyOnceWith('search', expect.any(String), {
            package: 'widgets',
            places: ['rows.1.title', 'rows.1.fields'],
        })
    })

    test('of many malformed rows has the first 10 places in the log', async () => {
        const rows = Array.from({ length: 12 }, (_, index) => ({ ...row(String(index)), id: '' }))
        const { search, error } = define(async () => rows)
        const failure = search({ ...request, limit: 100 })
        await expect(failure).rejects.toMatchObject({ reason: 'search_failed' })
        expect(error).toHaveBeenCalledExactlyOnceWith('search', expect.any(String), {
            package: 'widgets',
            places: Array.from({ length: 10 }, (_, index) => `rows.${index}.id`),
        })
    })
})

// The rules of a collection work only in a server. The two packages have the search of a feature until G59.

const manifestOf = (name: string) => `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: '${name}',
    version: '1.0.0',
    description: 'Notes',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`

const SCHEMA = `
import { bool, collection, date, defineSchema, eq, or, relation, text, user } from '@ferrobase/client/schema'
const isMine = row => eq(row.owner, user.id)
export default defineSchema({
    notes: collection({
        fields: {
            title: text({ required: true }),
            subtitle: text(),
            private: bool({ required: true }),
            owner: relation('users', { onDelete: 'cascade' }),
            edited: date({ required: true }),
        },
        indexes: [{ fields: ['owner'] }, { fields: ['edited'] }],
        rules: {
            read: row => or(eq(row.private, false), isMine(row)),
            create: isMine,
            update: isMine,
            delete: isMine,
        },
    }),
})
`

const serverOf = (name: string) => `
import { log, reject, rpc } from 'ferrobase:server'
import { defineSearch } from '../../../lib/search/define-search'

defineSearch({ rpc, log, reject }, '${name}', async ({ include, exclude, limit }, ctx) => {
    if ('admin' in ctx) throw new Error('full authority')
    const notes = await ctx.db.find('${name}/notes', {
        orderBy: [{ field: 'edited', direction: 'desc' }],
        limit: 1000,
    })
    const matches = notes.filter(({ title, subtitle }) => {
        const text = (title + ' ' + (subtitle ?? '')).toLowerCase()
        const has = term => text.includes(term.toLowerCase())
        return include.every(has) && !exclude.some(has)
    })
    if (include[0] === 'broken') throw new Error('no match for ' + include.join(' '))
    return matches.slice(0, limit + 1).map(note => ({
        id: note.id,
        title: note.title,
        subtitle: note.subtitle ?? undefined,
        at: note.edited,
    }))
})
`

/** A busy machine can pass the normal limits of the server code. No test here is about them. */
const NO_LIMIT_MS = 60 * 60 * 1000

/** A feature cannot import a file of core before G25. See `addModules` in `storage-source.test.ts`. */
function addModules(app: ScratchApp): void {
    const target = join(app.dir, 'lib/search')
    mkdirSync(target, { recursive: true })
    const modules = [
        'server/search/define-search',
        'server/internal/automation/error-kind',
        'shared/internal/lib/search/clean-term',
        'shared/lib/search/request-limits',
        'shared/lib/search/search-text',
        'shared/lib/search/types',
    ]
    for (const path of modules) {
        const text = readFileSync(resolve(import.meta.dirname, '../..', `${path}.ts`), 'utf8')
        writeFileSync(
            join(target, `${path.split('/').at(-1)}.ts`),
            text.replaceAll(/'@tinycld\/core\/[\w/-]*\/([\w-]+)'/g, "'./$1'")
        )
    }
}

function addPackage(app: ScratchApp, name: string): void {
    const directory = join(app.dir, 'packages', name)
    mkdirSync(join(directory, 'server'), { recursive: true })
    writeFileSync(join(directory, 'manifest.ts'), manifestOf(name))
    writeFileSync(join(directory, 'schema.ts'), SCHEMA)
    writeFileSync(join(directory, 'server/index.ts'), serverOf(name))
    app.run(['migrate', 'generate', '--package', name, '--name', 'init'])
}

describe('in a server', () => {
    let app: ScratchApp
    let server: TestServer
    let directory: string
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient
    let collaborator: SignedInClient
    let guest: SignedInClient
    const secretId = newId()

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-search-'))
        app = makeScratchApp({})
        addModules(app)
        addPage(app)
        addPackage(app, 'searchalpha')
        addPackage(app, 'searchbeta')
        for (const limit of ['CALL_LIMIT_MS', 'RUNTIME_LOAD_LIMIT_MS', 'RUNTIME_QUEUE_WAIT_MS']) {
            vi.stubEnv(`FERROBASE_SERVER_CODE_${limit}`, String(NO_LIMIT_MS))
        }
        try {
            server = await startWithLog(directory, binary =>
                startServer({ app: app.dir, env: 'test', binary })
            )
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
        owner = await clients.signIn('owner')
        collaborator = await clients.signIn('member')
        guest = await clients.signIn('guest')

        let day = 0
        const add = (name: string, title: string, subtitle: string, values = {}) => {
            day += 1
            return insert(collaborator, `${name}/notes`, {
                id: newId(),
                title,
                subtitle,
                private: false,
                owner: collaborator.id,
                edited: Date.UTC(2026, 0, day),
                ...values,
            })
        }
        await add('searchalpha', 'Onboarding checklist', 'Alpha onboarding subtitle')
        await add('searchalpha', 'Quarterly roadmap review', 'Alpha roadmap subtitle')
        await add('searchalpha', 'Roadmap 2026 planning', 'Alpha planning subtitle')
        await add('searchalpha', 'Onboarding secrets', 'Alpha private subtitle', {
            id: secretId,
            private: true,
        })
        await add('searchbeta', 'Design review: new onboarding flow', 'Beta onboarding subtitle')
        await add('searchbeta', 'Budget review', 'Beta budget subtitle')
    })

    afterAll(async () => {
        clients?.close()
        try {
            await server?.stop()
        } finally {
            app?.remove()
            rmSync(directory, { recursive: true, force: true })
        }
    })

    const search = (client: SignedInClient, args: object, name = 'searchalpha') =>
        client.connection.call(`${name}.search`, args) as Promise<SearchAnswer>

    async function titles(client: SignedInClient, include: string, name?: string) {
        const { rows } = await search(client, { include: [include], exclude: [] }, name)
        return rows.map(({ title }) => title)
    }

    test('gives no row that the caller cannot read', async () => {
        expect(await titles(collaborator, 'onboarding')).toEqual([
            'Onboarding secrets',
            'Onboarding checklist',
        ])
        // An owner of the organization is no exception
        expect(await titles(owner, 'onboarding')).toEqual(['Onboarding checklist'])
        expect(await titles(guest, 'secrets')).toEqual([])
    })

    test('a row goes away in the next search after the access ends', async () => {
        const setPrivate = (value: boolean) =>
            update(collaborator, 'searchalpha/notes', secretId, { private: value })
        await setPrivate(false)
        expect(await titles(owner, 'secrets')).toEqual(['Onboarding secrets'])
        await setPrivate(true)
        expect(await titles(owner, 'secrets')).toEqual([])
    })

    test('says that there are more, and tells no number', async () => {
        const answer = await search(owner, { include: ['roadmap'], exclude: [], limit: 1 })
        expect(answer).toEqual({
            rows: [
                {
                    id: expect.any(String),
                    title: 'Roadmap 2026 planning',
                    subtitle: 'Alpha planning subtitle',
                    at: Date.UTC(2026, 0, 3),
                },
            ],
            more: true,
        })
    })

    // A hidden row must not show in `more`
    test('`more` counts no row that the caller cannot read', async () => {
        const answer = await search(owner, { include: ['onboarding'], exclude: [], limit: 1 })
        expect(answer).toMatchObject({ rows: [{ title: 'Onboarding checklist' }], more: false })
    })

    test('an excluded term takes rows away, and alone gives nothing', async () => {
        const request = { include: ['review'], exclude: ['onboarding'] }
        const answer = await search(owner, request, 'searchbeta')
        expect(answer).toMatchObject({ rows: [{ title: 'Budget review' }], more: false })
        expect(await search(owner, { include: [], exclude: ['onboarding'] })).toEqual({
            rows: [],
            more: false,
        })
    })

    // The engine of the server has its own regular expressions
    test('cleans a term as the tests of `searchText` say', async () => {
        const nextLine = String.fromCodePoint(0x85)
        expect(await titles(owner, `${nextLine}-"quarterly"\t roadmap`)).toEqual([
            'Quarterly roadmap review',
        ])
    })

    test('each package gives its own rows', async () => {
        expect(await titles(owner, 'onboarding', 'searchbeta')).toEqual([
            'Design review: new onboarding flow',
        ])
    })

    test('refuses a wrong request', async () => {
        await expect(
            search(owner, { include: ['é'.repeat(129)], exclude: [] })
        ).rejects.toMatchObject({ code: 'rejected', reason: 'bad_search' })
    })

    test('a failure has no text of the user, in the answer and in the log', async () => {
        const failure = await search(owner, { include: ['broken', 'zanzibar'], exclude: [] }).catch(
            error => error
        )
        expect(failure).toMatchObject({ code: 'rejected', reason: 'search_failed' })
        expect(String(failure)).not.toContain('zanzibar')
        expect(linesOf(directory, 'searchalpha', 'ERROR')).toHaveLength(1)
        expect(logOf(directory)).not.toContain('zanzibar')
    })
})
