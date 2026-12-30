import { FerrobaseError, newId, type Row } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { createFerrobaseContext, type FerrobaseContextValue } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { createLiveQueryCollection, eq } from '@tanstack/db'
import { onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import {
    currentDb,
    type Db,
    openDb,
    reopenStaleDb,
    subscribeDb,
} from '@tinycld/core/client/lib/data'
import { belongsToForm, handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, performMutations } from '@tinycld/core/client/lib/mutations'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import {
    currentSession,
    openSession,
    type Session,
    signOutOf,
} from '@tinycld/core/client/lib/session'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import schema from '@tinycld/core/schema'
import appUsers from '@tinycld/core/schema/users'
import {
    connectAs,
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

// A browser tells a page of a change in another tab with an event, which Node does not have. The session listens from its
// import on. An `Auth` listens as long as its page lives, so the listeners that a test adds end with the test.
const browser = vi.hoisted(() => {
    const events = new EventTarget()
    const browser = { events, page: undefined as AbortController | undefined }
    globalThis.addEventListener = (type: string, listener: EventListenerOrEventListenerObject) =>
        events.addEventListener(type, listener, { signal: browser.page?.signal })
    return browser
})
beforeEach(() => {
    browser.page = new AbortController()
})
afterEach(() => browser.page?.abort())

vi.mock('ferrobase:packages/schemas', async () => {
    const { default: core } = await import('@tinycld/core/schema')
    return { schemas: { core } }
})

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

type Name = 'settings' | 'user_preferences'

let server: TestServer
let second: TestServer

beforeAll(async () => {
    ;[server, second] = await Promise.all([startCoreServer(), startCoreServer()])
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all([server?.stop(), second?.stop()])
})

/** A signed-in session with a store of its own, as on a device of its own. */
async function sessionOf(email: string): Promise<{ session: Session; id: string }> {
    const session = openSession({ url: server.url, storage: memoryStorage() })
    onTestFinished(() => session.close())
    await session.signIn(email, PASSWORD)
    const id = session.auth.user?.id
    if (id === undefined) throw new Error(`${email} is not signed in`)
    return { session, id }
}

async function dbOf(email: string): Promise<Db> {
    const { session, id } = await sessionOf(email)
    const db = openDb(session, id)
    onTestFinished(() => db.close())
    return db
}

const collectionOf = <N extends Name>({ context }: { context: FerrobaseContextValue }, name: N) =>
    context.collection({ package: 'core', collection: schema[name] })

/** The rows that the server gives to the user of `db`, not those that the client shows. */
function rowsOf({ connection }: Pick<Db, 'connection'>, name: Name): Promise<Row[]> {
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

function liveOf(db: { context: FerrobaseContextValue }, name: Name) {
    const live = createLiveQueryCollection({
        query: q => q.from({ row: collectionOf(db, name) }),
        startSync: true,
    })
    onTestFinished(() => live.cleanup())
    return live
}

const setting = (app: string, name = 'theme') => ({ id: newId(), app, name, value: { on: true } })
const namesOf = async (db: Db, app: string) =>
    (await rowsOf(db, 'settings')).filter(row => row.app === app).map(row => row.name)

describe('writes', () => {
    test('a refusal reaches the caller, and the row goes back', async () => {
        const guest = await server.signIn({ role: 'guest' })
        const connection = await connectAs(server, guest)
        onTestFinished(() => connection.close())
        const db = { context: createFerrobaseContext(connection, guest.id) }
        const settings = collectionOf(db, 'settings')
        const live = liveOf(db, 'settings')
        await live.preload()

        const write = performMutations(function* () {
            yield settings.insert(setting('guest'))
        })
        expect(live.toArray).toHaveLength(1)
        await expect(write).rejects.toMatchObject({ code: 'rule_denied' })
        expect(live.toArray).toEqual([])
    })

    test('sequential yields stop at the first failure', async () => {
        const db = await dbOf(OWNER)
        const settings = collectionOf(db, 'settings')
        await expect(
            performMutations(function* () {
                yield settings.insert(setting('sequence', ''))
                yield settings.insert(setting('sequence'))
            })
        ).rejects.toMatchObject({ code: 'rule_denied' })
        expect(await namesOf(db, 'sequence')).toEqual([])
    })

    test('an array of writes goes out at the same time', async () => {
        const db = await dbOf(OWNER)
        const settings = collectionOf(db, 'settings')
        await performMutations(function* () {
            yield [settings.insert(setting('array', 'a')), settings.insert(setting('array', 'b'))]
        })
        expect((await namesOf(db, 'array')).sort()).toEqual(['a', 'b'])
    })

    test('atomic saves all rows or none', async () => {
        const db = await dbOf(OWNER)
        const settings = collectionOf(db, 'settings')
        await atomic(() => settings.insert(setting('atomic', 'taken'))).when('settled')
        const failed = atomic(() => {
            settings.insert(setting('atomic', 'free'))
            settings.insert(setting('atomic', 'taken'))
        })
        await expect(failed.when('settled')).rejects.toMatchObject({ code: 'conflict' })
        expect(await namesOf(db, 'atomic')).toEqual(['taken'])
    })

    test('atomic writes to two collections', async () => {
        const db = await dbOf(OWNER)
        const app = 'two-collections'
        await atomic(() => {
            collectionOf(db, 'settings').insert(setting(app))
            collectionOf(db, 'user_preferences').insert({ ...setting(app), user: db.userId })
        }).when('settled')
        expect(await namesOf(db, app)).toEqual(['theme'])
        expect(await rowsOf(db, 'user_preferences')).toContainEqual(
            expect.objectContaining({ app })
        )
    })

    test('atomic with no write settles', async () => {
        await expect(atomic(() => {}).when('settled')).resolves.toBeDefined()
    })

    test('the form gets the field of a refused atomic write only for its own collection', async () => {
        const db = await dbOf(OWNER)
        const groups = db.context.collection({ collection: ferrobaseSchema.user_groups })
        const group = () => ({ id: newId(), name: 'Sales', description: '' })
        await atomic(() => groups.insert(group())).when('settled')

        /** The fields that a form of the collection gets for the error of `write`. */
        async function fieldsOf(write: () => void, collection?: string) {
            const error = await atomic(write)
                .when('settled')
                .catch((reason: unknown) => reason)
            expect(error).toMatchObject({ code: 'conflict', field: 'name' })
            const setError = vi.fn()
            const form = { setError, getValues: () => ({ name: '' }), collection }
            handleMutationErrorsWithForm(form)(error)
            return setError.mock.calls.map(([field]) => field)
        }

        const onlyGroup = () => {
            groups.insert(group())
        }
        // A setting has a `name` too, and the error does not tell which row failed
        const groupAndSetting = () => {
            groups.insert(group())
            collectionOf(db, 'settings').insert(setting('form'))
        }
        const heard = vi.fn()
        onTestFinished(onErrorNotice(heard))
        expect(await fieldsOf(onlyGroup, 'user_groups')).toEqual(['name'])
        expect(heard).not.toHaveBeenCalled()
        expect(await fieldsOf(onlyGroup, 'core/settings')).toEqual([])
        expect(await fieldsOf(onlyGroup)).toEqual([])
        expect(await fieldsOf(groupAndSetting, 'user_groups')).toEqual([])
        expect(heard).toHaveBeenCalledTimes(3)
    })

    test('a refused atomic write of a path in a column is of the collections with that column', async () => {
        const db = await dbOf(OWNER)
        const rules = db.context.collection({ package: 'core', collection: schema.rules })
        const error = await atomic(() => {
            rules.insert({
                id: newId(),
                name: 'r',
                scope: 'personal',
                owner: db.userId,
                trigger_ref: 'core:manual',
                trigger_config: {},
                conditions: {},
                actions: [],
            })
            collectionOf(db, 'settings').insert(setting('path'))
        })
            .when('settled')
            .catch((reason: unknown) => reason)

        expect(error).toMatchObject({ code: 'rejected', field: 'conditions.match' })
        expect(belongsToForm(error, 'core/rules')).toBe(true)
        expect(belongsToForm(error, 'core/settings')).toBe(false)
    })
})

describe('a collection by its address', () => {
    test('is the collection of its handle', async () => {
        const { context } = await dbOf(OWNER)
        expect(context.collectionByName('core/settings')).toBe(
            context.collection({ package: 'core', collection: schema.settings })
        )
        expect(context.collectionByName('users')).toBe(
            context.collection({ collection: appUsers.users })
        )
    })

    test.each([
        'core/none',
        'none/settings',
        'settings',
        'none',
        'core/settings/more',
        'core/constructor',
        'constructor',
    ])('is undefined for %s', async address => {
        const { context } = await dbOf(OWNER)
        expect(context.collectionByName(address)).toBeUndefined()
    })

    test('saves in a transaction, and holds no row after the end of the user', async () => {
        const db = await dbOf(OWNER)
        const settings = db.context.collectionByName('core/settings')
        if (settings === undefined) throw new Error('core has the collection settings')
        const live = createLiveQueryCollection({
            query: q => q.from({ row: settings }),
            startSync: true,
        })
        onTestFinished(() => live.cleanup())
        await live.preload()
        await atomic(() => settings.insert(setting('by-address'))).when('settled')
        expect(await namesOf(db, 'by-address')).toEqual(['theme'])
        expect(settings.size).toBeGreaterThan(0)
        db.close()
        expect(settings.size).toBe(0)
    })
})

describe('a change of the user', () => {
    test('a new Db holds nothing of the user before', async () => {
        const first = await dbOf(OWNER)
        const app = 'change-of-user'
        await atomic(() =>
            collectionOf(first, 'user_preferences').insert({ ...setting(app), user: first.userId })
        ).when('settled')
        const live = liveOf(first, 'user_preferences')
        // A subscriber, as a mounted screen: it must not keep the rows alive
        const subscription = live.subscribeChanges(() => {})
        onTestFinished(() => subscription.unsubscribe())
        await live.preload()
        expect(live.toArray).toContainEqual(expect.objectContaining({ app }))
        first.queryClient.setQueryData(['answer'], 'of the owner')

        first.close()
        expect(first.connection.status()).toBe('closed')
        expect(collectionOf(first, 'user_preferences').size).toBe(0)
        expect(live.size).toBe(0)
        expect(first.queryClient.getQueryData(['answer'])).toBeUndefined()

        const other = await dbOf(MEMBER)
        expect(other.context).not.toBe(first.context)
        expect(await rowsOf(other, 'user_preferences')).toEqual([])
        const otherLive = liveOf(other, 'user_preferences')
        await otherLive.preload()
        expect(otherLive.toArray).toEqual([])
    })

    test('a write that waits when the Db closes ends with an error', async () => {
        const db = await dbOf(OWNER)
        const write = atomic(() => collectionOf(db, 'settings').insert(setting('closing')))
        db.close()
        await expect(write.when('settled')).rejects.toBeInstanceOf(FerrobaseError)
    })
})

describe('the Db of the app', () => {
    /** Signs in on the current session, which stays the same object. */
    async function signIn(email: string, password = PASSWORD): Promise<Db> {
        await currentSession()?.signIn(email, password)
        const db = currentDb()
        if (db === null) throw new Error('a signed-in user has no Db')
        return db
    }

    const settled = (db: Db) => untilPasses(() => expect(db.connection.status()).toBe('open'))

    test('follows the user on the same Auth object', async () => {
        setActiveServer(server.url)
        await currentSession()?.auth.start()
        expect(currentDb()).toBeNull()

        const owner = await signIn(OWNER)
        const auth = currentSession()?.auth
        expect(owner.userId).toBe(auth?.user?.id)
        expect(currentDb()).toBe(owner)

        const member = await signIn(MEMBER)
        expect(currentSession()?.auth).toBe(auth)
        expect(member.userId).not.toBe(owner.userId)
        expect(owner.connection.status()).toBe('closed')

        const seen: (Db | null)[] = []
        onTestFinished(subscribeDb(() => seen.push(currentDb())))
        await auth?.signOut()
        expect(member.connection.status()).toBe('closed')
        expect(currentDb()).toBeNull()
        expect(seen).toEqual([null])
    })

    test('opens again after the server refused the version, and only then', async () => {
        setActiveServer(server.url)
        await currentSession()?.auth.start()
        const refused = await signIn(OWNER)
        await settled(refused)
        reopenStaleDb()
        expect(currentDb()).toBe(refused)

        vi.spyOn(refused.connection, 'status').mockReturnValue('stale')
        const seen: (Db | null)[] = []
        onTestFinished(subscribeDb(() => seen.push(currentDb())))
        reopenStaleDb()
        // The screens stay until the new connection works, because a new `Db` starts them again
        expect(currentDb()).toBe(refused)
        expect(seen).toEqual([])
        await vi.waitFor(() => expect(currentDb()).not.toBe(refused), { timeout: 5_000 })
        const opened = currentDb()
        expect(opened?.connection.status()).toBe('open')
        expect(opened?.userId).toBe(refused.userId)
        expect(refused.isClosed).toBe(true)
        expect(seen).toEqual([opened])
        await currentSession()?.auth.signOut()
        reopenStaleDb()
        expect(currentDb()).toBeNull()
    })

    test('a sign-out while it opens again ends the new one too', async () => {
        setActiveServer(server.url)
        await currentSession()?.auth.start()
        const refused = await signIn(OWNER)
        await settled(refused)
        vi.spyOn(refused.connection, 'status').mockReturnValue('stale')
        const seen: (Db | null)[] = []
        onTestFinished(subscribeDb(() => seen.push(currentDb())))
        reopenStaleDb()
        await currentSession()?.auth.signOut()
        const member = await signIn(MEMBER)
        await settled(member)
        expect(currentDb()).toBe(member)
        expect(seen).toEqual([null, member])
    })

    /**
     * The next sockets are as on a slow network: the server ends the session before it reads their close, and its own
     * close (4003) waits. `restore` makes normal sockets again.
     */
    function slowSockets() {
        const arrived = Promise.withResolvers<void>()
        const released = Promise.withResolvers<void>()
        const given = Promise.withResolvers<void>()
        const RealSocket = WebSocket
        class SlowSocket extends RealSocket {
            override close() {}
            override addEventListener(type: string, listener: (event: Event) => void) {
                super.addEventListener(type, async (event: Event) => {
                    // The server also closes a socket that the client left before its `hello`, with another code
                    if (type === 'close' && (event as CloseEvent).code === 4003) {
                        arrived.resolve()
                        await released.promise
                        setTimeout(given.resolve)
                    }
                    listener(event)
                })
            }
        }
        vi.stubGlobal('WebSocket', SlowSocket)
        onTestFinished(() => {
            vi.unstubAllGlobals()
        })
        return {
            sessionClose: arrived.promise,
            restore: () => vi.stubGlobal('WebSocket', RealSocket),
            giveClose: () => {
                released.resolve()
                return given.promise
            },
        }
    }

    test.each([
        ['on this device', false],
        ['on each device', true],
    ])('a close of the old session after a sign-out %s leaves the new one', async (_, everywhere) => {
        setActiveServer(server.url)
        const slow = slowSockets()
        const old = await signIn(OWNER)
        await settled(old)
        slow.restore()

        const { isEnded } = await signOutOf(old.auth, { everywhere })
        expect(await isEnded).toBe(true)
        await slow.sessionClose
        const next = await signIn(OWNER)
        await slow.giveClose()
        expect(next.auth.state).toBe('signedIn')
        expect(currentDb()).toBe(next)
        await settled(next)
        await next.auth.signOut()
    })

    test('a close of an impersonation that ended leaves the session of the superuser', async () => {
        setActiveServer(server.url)
        const target = await signIn(MEMBER)
        const superuser = await signIn('admin@tinycld.org', 'AdminPass1234!')
        const { auth } = superuser
        await settled(superuser)
        const slow = slowSockets()
        await auth.impersonate(target.userId)
        const acting = currentDb()
        if (acting === null) throw new Error('an impersonation has no Db')
        await settled(acting)
        slow.restore()

        await auth.stopImpersonation()
        await slow.sessionClose
        await slow.giveClose()
        expect(auth.state).toBe('signedIn')
        expect(currentDb()?.userId).toBe(superuser.userId)
        await auth.signOut()
    })

    test('the end of the session before connects the present one again', async () => {
        setActiveServer(server.url)
        const db = await signIn(OWNER)
        await settled(db)
        const before = db.auth.session?.id ?? ''
        expect(await signIn(OWNER)).toBe(db)
        expect(db.auth.session?.id).not.toBe(before)

        const ready = vi.fn()
        db.connection.onReady?.(ready)
        ready.mockClear()
        await db.auth.endSession(before)
        await untilPasses(() => expect(ready).toHaveBeenCalledTimes(1))
        expect(db.auth.state).toBe('signedIn')
        await db.auth.signOut()
    })

    test('the end of the present session by the server signs the user out', async () => {
        setActiveServer(server.url)
        const db = await signIn(OWNER)
        await settled(db)
        const { session } = await sessionOf(OWNER)
        await signOutOf(session.auth, { everywhere: true })
        await untilPasses(() => expect(db.auth.state).toBe('signedOut'))
        expect(currentDb()).toBeNull()
    })

    // The change of the row can arrive before the answer of its write. The database then holds the row back until the
    // answer, and the end of the user takes it away.
    test('a sign-out while a save is on the wire gives no unhandled rejection', async () => {
        const unhandled: unknown[] = []
        const onUnhandled = (reason: unknown) => unhandled.push(reason)
        process.on('unhandledRejection', onUnhandled)
        onTestFinished(() => {
            process.off('unhandledRejection', onUnhandled)
        })
        const changed = vi.fn()
        class NoAnswerSocket extends WebSocket {
            constructor(url: string) {
                super(url)
                // The first listener, so it runs before the one of the connection
                this.addEventListener('message', event => {
                    const { t } = JSON.parse(String(event.data))
                    if (t === 'writeResult') event.stopImmediatePropagation()
                    if (t === 'change') changed()
                })
            }
        }
        vi.stubGlobal('WebSocket', NoAnswerSocket)
        onTestFinished(() => {
            vi.unstubAllGlobals()
        })

        setActiveServer(server.url)
        const db = await signIn(OWNER)
        const live = liveOf(db, 'settings')
        await live.preload()
        const save = atomic(() => collectionOf(db, 'settings').insert(setting('sign-out')))
        const failed = expect(save.when('settled')).rejects.toMatchObject({
            code: 'unknown_outcome',
        })
        await untilPasses(() => expect(changed).toHaveBeenCalled())
        await currentSession()?.auth.signOut()
        await failed
        // Node reports an unhandled rejection before the next turn
        await new Promise(resolve => setImmediate(resolve))
        expect(currentDb()).toBeNull()
        expect(live.size).toBe(0)
        expect(unhandled).toEqual([])
    })

    // The refresh token of the browser is one cookie for all tabs, so another tab can change its user
    test('has no data after a refresh that gives another user', async () => {
        setActiveServer(server.url)
        const owner = await signIn(OWNER)
        const live = liveOf(owner, 'user_preferences')
        await live.preload()
        const auth = currentSession()?.auth

        // With no `plainStorage`, the tab writes its user where this one reads it, as two tabs of a browser do
        const otherTab = createAuth({ url: server.url, storage: tokenStorage })
        await otherTab.signIn(MEMBER, PASSWORD)
        const memberId = otherTab.user?.id
        expect(memberId).toBeDefined()
        // With no socket the client gets its next token with the stored refresh token, when the token in memory is old
        owner.connection.close()
        const later = Date.now() + 60 * 60 * 1000
        const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
        onTestFinished(() => clock.mockRestore())
        await auth?.accessToken()

        // Ferrobase gives no session of another user to this `Auth`. The event of the other tab then opens a new one
        expect(currentSession()?.auth).toBe(auth)
        expect(auth?.user).toBeNull()
        expect(currentDb()).toBeNull()
        expect(live.size).toBe(0)
        expect(collectionOf(owner, 'user_preferences').size).toBe(0)

        // A browser keeps the other tab's token in its cookie. This store is not a cookie, and the refresh removed the
        // token from it, so the other tab writes one again. Then its event comes
        await otherTab.signIn(MEMBER, PASSWORD)
        browser.events.dispatchEvent(
            Object.assign(new Event('storage'), { key: 'ferrobase.user.test', newValue: memberId })
        )
        await untilPasses(() => expect(currentDb()?.userId).toBe(memberId))
    })

    test('closes the connection in the call that changes the server', async () => {
        setActiveServer(server.url)
        const first = await signIn(OWNER)
        await settled(first)
        const auth = currentSession()?.auth

        setActiveServer(second.url)
        expect(first.connection.status()).toBe('closed')
        expect(currentDb()).toBeNull()
        const other = await signIn(OWNER)
        await settled(other)

        // The user of the first server is still signed in there
        setActiveServer(server.url)
        expect(other.connection.status()).toBe('closed')
        expect(currentSession()?.auth).toBe(auth)
        expect(currentDb()?.userId).toBe(first.userId)
        expect(currentDb()).not.toBe(first)
        expect(new Set([first.key, other.key, currentDb()?.key]).size).toBe(3)
    })

    test('its fetch sends nothing as the next user', async () => {
        setActiveServer(server.url)
        const owner = await signIn(OWNER)
        expect((await owner.fetch('/api/auth/sessions')).status).toBe(200)
        const member = await signIn(MEMBER)
        const refused = owner.fetch('/api/auth/sessions')
        await expect(refused).rejects.toMatchObject({ code: 'other_user' })
        expect((await member.fetch('/api/auth/sessions')).status).toBe(200)
    })

    test('a route call that waits for its turn does not go out as the next user', async () => {
        setActiveServer(server.url)
        const owner = await signIn(OWNER)
        const { queryClient } = owner
        const runs: string[] = []
        /** A call of a mutation with a scope: each one waits for the one before. */
        const call = (name: string, mutationFn: () => Promise<unknown>) =>
            queryClient
                .getMutationCache()
                .build(queryClient, {
                    scope: { id: 'calls' },
                    mutationFn: () => {
                        runs.push(name)
                        return mutationFn()
                    },
                })
                .execute(undefined)
        let endFirst = () => {}
        const first = call('first', () => new Promise<void>(resolve => (endFirst = resolve)))
        const second = call('second', () => owner.fetch('/api/auth/sessions'))
        await untilPasses(() => expect(runs).toEqual(['first']))
        await signIn(MEMBER)
        const refused = expect(second).rejects.toMatchObject({ code: 'other_user' })
        endFirst()
        await first
        await refused
        expect(runs).toEqual(['first', 'second'])
    })

    test('a listener that throws does not stop the others', async () => {
        setActiveServer(server.url)
        await currentSession()?.auth.signOut()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        onTestFinished(() => logged.mockRestore())
        const failure = new Error('boom')
        onTestFinished(
            subscribeDb(() => {
                throw failure
            })
        )
        const heard = vi.fn()
        onTestFinished(subscribeDb(heard))
        await signIn(OWNER)
        expect(heard).toHaveBeenCalledTimes(1)
        expect(logged).toHaveBeenCalledWith('[core.data.listener]', failure)
    })

    test('an impersonation has the rows of the target, and its fetch refuses', async () => {
        setActiveServer(server.url)
        const target = await signIn(MEMBER)
        await currentSession()?.signIn('admin@tinycld.org', 'AdminPass1234!')
        const superuser = currentDb()
        const auth = currentSession()?.auth
        await auth?.impersonate(target.userId)

        const acting = currentDb()
        expect(acting?.userId).toBe(target.userId)
        expect(auth?.user?.id).toBe(superuser?.userId)
        expect(superuser?.isClosed).toBe(true)
        // Not a code of the end of a session: the person must see why the request did not go out
        const refused = acting?.fetch('/api/auth/sessions')
        await expect(refused).rejects.toMatchObject({ code: 'impersonating' })

        await auth?.stopImpersonation()
        expect(currentDb()?.userId).toBe(superuser?.userId)
        expect((await currentDb()?.fetch('/api/auth/sessions'))?.status).toBe(200)
    })

    test('a store with the content of a record goes back at a change of the user', async () => {
        setActiveServer(server.url)
        await currentSession()?.auth.signOut()
        const useDraft = create<{ text: string }>()(() => ({ text: '' }))
        resetOnUserChange(useDraft)
        useDraft.setState({ text: 'before the sign-in' })
        await signIn(OWNER)
        expect(useDraft.getState().text).toBe('before the sign-in')

        useDraft.setState({ text: 'of the owner' })
        await signIn(MEMBER)
        expect(useDraft.getState()).toEqual({ text: '' })
        useDraft.setState({ text: 'of the member' })
        await currentSession()?.auth.signOut()
        expect(useDraft.getState()).toEqual({ text: '' })
    })

    test('follows another Auth of the same server', async () => {
        setActiveServer(server.url)
        const owner = await signIn(OWNER)
        const auth = currentSession()?.auth
        // With no `plainStorage`, the tab writes its user where this one reads it, as two tabs of a browser do
        const otherTab = createAuth({ url: server.url, storage: tokenStorage })
        await otherTab.signIn(MEMBER, PASSWORD)
        const newValue = otherTab.user?.id
        browser.events.dispatchEvent(
            Object.assign(new Event('storage'), { key: 'ferrobase.user.test', newValue })
        )
        // In the same call, before the new one knows its user
        expect(currentSession()?.auth).not.toBe(auth)
        expect(owner.connection.status()).toBe('closed')
        expect(currentDb()).toBeNull()
        await untilPasses(() => expect(currentDb()?.userId).toBe(newValue))
        await expect(owner.fetch('/api/auth/sessions')).rejects.toMatchObject({
            code: 'other_user',
        })
    })

    test('keeps its Db when the token changes and the user stays', async () => {
        setActiveServer(server.url)
        const db = await signIn(OWNER)
        const heard = vi.fn()
        onTestFinished(subscribeDb(heard))
        await signIn(OWNER)
        expect(currentDb()).toBe(db)
        expect(heard).not.toHaveBeenCalled()
        await settled(db)
    })
})

test('a query by an indexed field asks only for its rows', async () => {
    const db = await dbOf(OWNER)
    const settings = collectionOf(db, 'settings')
    await atomic(() => settings.insert(setting('filtered'))).when('settled')
    const live = createLiveQueryCollection({
        query: q => q.from({ row: settings }).where(({ row }) => eq(row.app, 'filtered')),
    })
    onTestFinished(() => live.cleanup())
    await live.preload()
    expect(live.toArray).toHaveLength(1)
})
