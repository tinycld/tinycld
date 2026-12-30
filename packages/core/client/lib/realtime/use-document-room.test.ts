// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { type Connection, newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import type { YjsProvider } from '@ferrobase/client/yjs'
import '@ferrobase/client/yjs'
import { cleanup, getConfig, renderHook } from '@testing-library/react'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'
import { useDocumentRoom } from '@tinycld/core/client/lib/realtime/use-document-room'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs } from '@tinycld/core/server/internal/test-server'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { ScreenFocus } from '../../../../../tests/focus-effect'

vi.mock('one', () => import('../../../../../tests/focus-effect'))

const SCHEMA = `
import { collection, defineSchema, enumOf, eq, inList, or, relation, text, user, yjs } from '@ferrobase/client/schema'
export default defineSchema({
    pages: collection({
        fields: {
            title: text({ required: true }),
            owner: relation('users', { required: true, onDelete: 'cascade' }),
            access: enumOf(['edit', 'read', 'none'], { required: true }),
            body: yjs(),
        },
        rules: {
            read: row => or(eq(row.owner, user.id), inList(row.access, ['edit', 'read'])),
            update: row => or(eq(row.owner, user.id), eq(row.access, 'edit')),
        },
    }),
})
`

const PAGES = 'widgets/pages'

let app: ScratchApp
let server: TestServer
let owner: { id: string; token: string }
let member: { id: string; token: string }

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    owner = await server.signIn({ role: 'member' })
    member = await server.signIn({ role: 'member' })
    await server.records.update('users', member.id, { name: 'Mia Member' })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

// The tests take the network of one user away. Each user has a host name of their own, so that the other one stays.
const network = { isCut: false, sockets: new Set<WebSocket>() }
const MEMBER_HOST = '//localhost:'
let RealSocket: typeof WebSocket

function cuttableSocket() {
    return class extends RealSocket {
        constructor(url: string | URL) {
            const isOfMember = String(url).includes(MEMBER_HOST)
            // Nothing listens at port 9
            super(isOfMember && network.isCut ? 'ws://127.0.0.1:9' : url)
            if (isOfMember) network.sockets.add(this)
        }
    }
}

function cutNetwork(): void {
    network.isCut = true
    for (const socket of network.sockets) socket.close()
    network.sockets.clear()
}

const opened: Array<() => void> = []
let db: Db

beforeEach(() => {
    network.isCut = false
    network.sockets.clear()
    RealSocket = globalThis.WebSocket
    vi.stubGlobal('WebSocket', cuttableSocket())
    db = dbOf(member, server.url.replace('//127.0.0.1:', MEMBER_HOST))
})

afterEach(() => {
    cleanup()
    for (const close of opened.splice(0).reverse()) close()
    vi.unstubAllGlobals()
})

function dbOf({ id, token }: { id: string; token: string }, url: string): Db {
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const made = openDb({ url, auth }, id)
    opened.push(() => made.close())
    return made
}

/** Work outside React: what the server sends meanwhile renders the hook, and that is no `act`. */
const outside = <T>(work: () => Promise<T>): Promise<T> => getConfig().asyncWrapper(work)

const until = (check: () => void) =>
    outside(() => vi.waitFor(check, { timeout: 20_000, interval: 20 }))

const pause = (ms: number) => outside(() => new Promise<void>(resolve => setTimeout(resolve, ms)))

const change = (id: string, values: Record<string, unknown>) =>
    outside(() => server.records.update(PAGES, id, values))

async function newPage(): Promise<{ id: string; body: string }> {
    const values = { id: newId(), title: 'A page', owner: owner.id, access: 'edit' }
    const row = await outside(() => server.records.create(PAGES, values))
    return { id: values.id, body: String(row.body) }
}

interface Mount {
    db?: Db
    isFocused?: boolean
}

/** A part of a page that asks for the room of `documentId`. */
function mount(documentId: string | null, { db: of = db, isFocused = true }: Mount = {}) {
    const screen = { isFocused }
    const renders: Array<{ documentId: string | null; room: DocumentRoom }> = []
    const view = renderHook(
        ({ id }: { id: string | null }) => {
            const room = useDocumentRoom(id)
            renders.push({ documentId: id, room })
            return room
        },
        {
            initialProps: { id: documentId },
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(
                    DbProvider,
                    { db: of },
                    createElement(ScreenFocus, { value: screen.isFocused }, children)
                ),
        }
    )
    const focus = (next: boolean) => {
        screen.isFocused = next
        view.rerender({ id: documentId })
    }
    return { ...view, renders, focus, room: () => view.result.current }
}

async function mountSynced(documentId: string, options?: Mount) {
    const part = mount(documentId, options)
    await until(() => expect(part.room().status).toBe('synced'))
    return part
}

interface Other {
    doc: Y.Doc
    awareness: Awareness
    provider: YjsProvider
    connection: Connection
}

/** The owner of the page, in a client of their own with no React. */
async function otherClient(documentId: string): Promise<Other> {
    const connection = await outside(() => connectAs(server, owner))
    const doc = new Y.Doc()
    const awareness = new Awareness(doc)
    const provider = connection.yjs.open(documentId, doc, { awareness })
    opened.push(() => {
        awareness.destroy()
        connection.close()
    })
    await outside(() => provider.synced)
    return { doc, awareness, provider, connection }
}

const textOf = (doc: Y.Doc | null) => doc?.getText('t').toString()
const write = (doc: Y.Doc | null, text: string) => {
    if (doc === null) throw new Error('the room has no document')
    doc.getText('t').insert(doc.getText('t').length, text)
}

/** The people that `other` sees in the room, and not its own state. */
const seenBy = ({ awareness }: Other) =>
    [...awareness.getStates()]
        .filter(([client]) => client !== awareness.clientID)
        .flatMap(([, state]) => (state.user ? [state.user] : []))

test('two parts of a page get one room', async () => {
    const { body } = await newPage()
    const first = mount(body)
    const second = mount(body)
    await until(() => expect(first.room().status).toBe('synced'))
    await until(() => expect(second.room().status).toBe('synced'))
    expect(second.room().doc).toBe(first.room().doc)
    expect(second.room().awareness).toBe(first.room().awareness)
    expect(second.room().error).toBeNull()

    // One of them goes, and the room stays for the other one
    first.unmount()
    await pause(2_000)
    write(second.room().doc, 'still here')
    const other = await otherClient(body)
    await until(() => expect(textOf(other.doc)).toBe('still here'))
})

test('a new mount of the same id does not leave and join again', async () => {
    const { body } = await newPage()
    const first = await mountSynced(body)
    const { doc } = first.room()
    first.unmount()
    const second = mount(body)
    // Also in the first render: the screen does not load again
    expect(second.renders[0]?.room.doc).toBe(doc)
    await until(() => expect(second.room().status).toBe('synced'))
    expect(second.room().doc).toBe(doc)
})

test('a room with no part and nothing to save ends', async () => {
    const { body } = await newPage()
    const first = await mountSynced(body)
    const { doc } = first.room()
    first.unmount()
    await pause(2_000)
    const second = await mountSynced(body)
    expect(second.room().doc).not.toBe(doc)
})

test('edits of an outage stay after the last part left, and reach the server', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const first = await mountSynced(body)
    const { doc } = first.room()
    cutNetwork()
    await until(() => expect(first.room().status).toBe('offline'))
    // Offline keeps the right to edit
    expect(first.room().canEdit).toBe(true)
    write(doc, 'typed offline')
    await until(() => expect(first.room().isSaved).toBe(false))
    first.unmount()
    await pause(2_000)

    // The person comes back and finds the same edits
    const back = mount(body)
    expect(back.room().doc).toBe(doc)
    expect(textOf(back.room().doc)).toBe('typed offline')
    back.unmount()
    await pause(2_000)

    network.isCut = false
    await until(() => expect(textOf(other.doc)).toBe('typed offline'))
    // With all saved, the room with no part ends
    await pause(3_000)
    const later = await mountSynced(body)
    expect(later.room().doc).not.toBe(doc)
})

test('isSaved is false until the server has the edit', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    await until(() => expect(part.room().isSaved).toBe(true))
    const before = part.renders.length
    for (const letter of 'letters') {
        write(part.room().doc, letter)
        await pause(30)
    }
    await until(() => expect(part.room().isSaved).toBe(false))
    await until(() => expect(part.room().isSaved).toBe(true))
    await until(() => expect(textOf(other.doc)).toBe('letters'))
    // Not one render for each letter
    expect(part.renders.length - before).toBeLessThan('letters'.length)
})

test('the right to edit goes away and comes back', async () => {
    const { id, body } = await newPage()
    const part = mount(body)
    expect(part.room().canEdit).toBe(false)
    await until(() => expect(part.room().canEdit).toBe(true))

    await change(id, { access: 'read' })
    await until(() => expect(part.room().status).toBe('readOnly'))
    expect(part.room().canEdit).toBe(false)

    await change(id, { access: 'edit' })
    await until(() => expect(part.room().canEdit).toBe(true))
    expect(part.room().status).toBe('synced')
})

// The server refuses an update for the right only when the right goes away after it got the update and before it saved
// it, some 20 ms (G167 in `FERROBASE-GAPS.md`: a test server cannot make that longer). So the test takes the right away
// at one time after the edit and then at another, until one falls in that time.
async function makeRefusal(id: string, part: ReturnType<typeof mount>): Promise<string> {
    let text = ''
    for (let attempt = 0; attempt < 60; attempt++) {
        const before = part.renders.length
        write(part.room().doc, 'x')
        text += 'x'
        await pause(30 + (attempt % 20) * 2)
        await change(id, { access: 'read' })
        await until(() => expect(part.room().status).toBe('readOnly'))
        await pause(200)
        const made = part.renders.slice(before).some(({ room }) => room.reason === 'reopen')
        if (made) return text
        await change(id, { access: 'edit' })
        await until(() => expect(part.room()).toMatchObject({ canEdit: true, isSaved: true }))
    }
    throw new Error('the server refused no update')
}

test('an edit that the server refused for the right is sent when the right comes back', async () => {
    const { id, body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    const text = await makeRefusal(id, part)
    // Long enough for the room to open the document again
    await pause(1_000)
    expect(part.room().isSaved).toBe(false)
    expect(textOf(other.doc)).toBe(text.slice(0, -1))

    await change(id, { access: 'edit' })
    await until(() => expect(textOf(other.doc)).toBe(text))
    await until(() => expect(part.room().isSaved).toBe(true))
    expect(part.room().canEdit).toBe(true)
})

test('a room that the server ended is not given to a new part', async () => {
    const { id, body } = await newPage()
    const first = await mountSynced(body)
    await change(id, { access: 'none' })
    await until(() => expect(first.room().status).toBe('closed'))
    expect(first.room().error?.code).toBe('not_allowed')
    expect(first.room().canEdit).toBe(false)

    await change(id, { access: 'edit' })
    const second = await mountSynced(body)
    expect(second.room().doc).not.toBe(first.room().doc)
    expect(second.room().error).toBeNull()
    expect(first.room().status).toBe('closed')
})

test('a room that cannot open says why', async () => {
    const part = mount('not-an-id')
    await until(() => expect(part.room().status).toBe('closed'))
    expect(part.room().error?.code).toBe('invalid_id')
})

test('another id never shows the room of the old one', async () => {
    const [first, second] = [await newPage(), await newPage()]
    const part = await mountSynced(first.body)
    const old = part.room().doc
    write(old, 'of the first')
    part.rerender({ id: second.body })
    await until(() => expect(part.room().status).toBe('synced'))
    expect(textOf(part.room().doc)).toBe('')
    part.rerender({ id: null })
    expect(part.room()).toMatchObject({ doc: null, awareness: null, status: 'loading' })

    const wrong = part.renders.filter(
        ({ documentId, room }) => documentId !== first.body && room.doc === old
    )
    expect(wrong).toEqual([])
})

test('another Db never shows the room of the old one', async () => {
    const { body } = await newPage()
    let of = db
    const renders: Array<{ of: Db; doc: Y.Doc | null }> = []
    const view = renderHook(
        () => {
            const room = useDocumentRoom(body)
            renders.push({ of, doc: room.doc })
            return room
        },
        {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(DbProvider, { db: of }, children),
        }
    )
    await until(() => expect(view.result.current.status).toBe('synced'))
    const old = view.result.current.doc
    of = dbOf(member, server.url)
    view.rerender()
    await until(() => expect(view.result.current.status).toBe('synced'))
    expect(renders.filter(render => render.of !== db && render.doc === old)).toEqual([])
})

test('the others see the user while a part is in front', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    const me = { id: member.id, name: 'Mia Member', color: colorForUser(member.id) }
    await until(() => expect(seenBy(other)).toEqual([me]))
    expect(part.room().user).toEqual(me)
    part.room().awareness?.setLocalStateField('view', 'top')
    const view = () => [...other.awareness.getStates().values()].find(state => state.user)?.view
    await until(() => expect(view()).toBe('top'))

    // Another page is in front
    part.focus(false)
    await until(() => expect(seenBy(other)).toEqual([]))
    part.focus(true)
    await until(() => expect(seenBy(other)).toEqual([me]))
    await until(() => expect(view()).toBe('top'))

    // The browser takes the page away, and gives it back
    window.dispatchEvent(new Event('pagehide'))
    await until(() => expect(seenBy(other)).toEqual([]))
    window.dispatchEvent(new Event('pageshow'))
    await until(() => expect(seenBy(other)).toEqual([me]))
    await until(() => expect(view()).toBe('top'))

    part.unmount()
    await until(() => expect(seenBy(other)).toEqual([]))
})

test('one part in front is enough, and a new name shows in the same room', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const front = await mountSynced(body)
    const behind = await mountSynced(body, { isFocused: false })
    await until(() => expect(seenBy(other)).toHaveLength(1))
    const clients = () =>
        [...other.awareness.getStates().keys()].filter(id => id !== other.awareness.clientID)
    const [client] = clients()

    await outside(() => server.records.update('users', member.id, { name: 'Mia Renamed' }))
    await until(() => expect(seenBy(other)[0]?.name).toBe('Mia Renamed'))
    expect(behind.room().user?.name).toBe('Mia Renamed')
    expect(front.room().doc).toBe(behind.room().doc)
    expect(clients()).toEqual([client])

    front.unmount()
    await until(() => expect(seenBy(other)).toEqual([]))
    await outside(() => server.records.update('users', member.id, { name: 'Mia Member' }))
})

test('after an outage the user shows again', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    await until(() => expect(seenBy(other)).toHaveLength(1))
    cutNetwork()
    await until(() => expect(part.room().status).toBe('offline'))
    await until(() => expect(seenBy(other)).toEqual([]))
    network.isCut = false
    await until(() => expect(seenBy(other)).toHaveLength(1))
})
