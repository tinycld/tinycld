// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { type Connection, newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import type { YjsProvider } from '@ferrobase/client/yjs'
import '@ferrobase/client/yjs'
import { act, cleanup, getConfig, renderHook } from '@testing-library/react'
import { useLostWorkStore } from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import {
    currentDb,
    type Db,
    openDb,
    reopenStaleDb,
    subscribeDb,
} from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type {
    DocumentRoom,
    DocumentRoomOptions,
    LostWorkRecord,
} from '@tinycld/core/client/lib/realtime/types'
import { useDocumentRoom } from '@tinycld/core/client/lib/realtime/use-document-room'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs } from '@tinycld/core/server/internal/test-server'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { createElement, type ReactNode, useSyncExternalStore } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { ScreenFocus } from '../../../../../tests/focus-effect'

vi.mock('one', () => import('../../../../../tests/focus-effect'))

// As on native: the app chooses its server, so the session of the app follows that choice and not the address of a page
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))

// As on native: a refused version of the app does not load the page again, and the app makes a new connection
vi.mock('@tinycld/core/client/internal/lib/client-build', () => ({
    clientBuild: () => ({ onStale: () => {} }),
}))

const SCHEMA = `
import { collection, defineSchema, enumOf, eq, inList, or, relation, text, user, yjs } from '@ferrobase/client/schema'
export default defineSchema({
    pages: collection({
        fields: {
            title: text({ required: true }),
            owner: relation('users', { required: true, onDelete: 'cascade' }),
            access: enumOf(['edit', 'read', 'none'], { required: true }),
            body: yjs({ protectedKeys: ['locked'] }),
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
// What the socket of the member sent of the documents
const sent = { isUpdateLost: false, lostUpdates: 0, stateRequests: 0, updates: 0, delayMs: 0 }
// And the `ack`s that it got
const received = { acks: 0 }
// The limit of a transfer that the member gets from the server, when a test sets a small one
const limits = { maxTransferBytes: null as number | null }
const MEMBER_HOST = '//localhost:'
// The kinds of the binary frames
const UPDATE = 1
const STATE_REQUEST = 2
const ACK = 6
const ERROR = 8
const CLOSED = 9
let RealSocket: typeof WebSocket

function cuttableSocket() {
    return class extends RealSocket {
        constructor(url: string | URL) {
            const isOfMember = String(url).includes(MEMBER_HOST)
            // Nothing listens at port 9
            super(isOfMember && network.isCut ? 'ws://127.0.0.1:9' : url)
            if (!isOfMember) return
            network.sockets.add(this)
            this.addEventListener('message', event => {
                const { data } = event as MessageEvent
                if (data instanceof ArrayBuffer && new Uint8Array(data)[0] === ACK) received.acks++
            })
        }

        // The test server takes no other limit of a transfer (G167), so the `ready` of the server is changed here
        addEventListener(...args: Parameters<WebSocket['addEventListener']>): void {
            const [type, listener, options] = args
            if (type !== 'message' || typeof listener !== 'function') {
                super.addEventListener(type, listener, options)
                return
            }
            super.addEventListener(type, event => {
                const { data } = event as MessageEvent
                const isReady = typeof data === 'string' && data.includes('"t":"ready"')
                if (!isReady || limits.maxTransferBytes === null) {
                    listener.call(this, event)
                    return
                }
                const ready = JSON.parse(data)
                ready.limits.maxTransferBytes = limits.maxTransferBytes
                listener.call(this, new MessageEvent('message', { data: JSON.stringify(ready) }))
            })
        }

        send(data: Parameters<WebSocket['send']>[0]): void {
            // A text is a JSON frame. The first byte of a binary frame is its kind (`client/src/yjs/wire.ts`)
            const kind =
                data instanceof Uint8Array && this.url.includes(MEMBER_HOST) ? data[0] : null
            if (kind === STATE_REQUEST) sent.stateRequests++
            if (kind === UPDATE && sent.isUpdateLost) {
                sent.lostUpdates++
                return
            }
            if (kind === UPDATE) sent.updates++
            if (sent.delayMs === 0 || !this.url.includes(MEMBER_HOST)) {
                super.send(data)
                return
            }
            // A slow network. Timers of one delay keep the order of the frames
            setTimeout(() => {
                if (this.readyState === RealSocket.OPEN) super.send(data)
            }, sent.delayMs)
        }
    }
}

/**
 * Gives the client the `error` `refused_read_only` of `documentId`, as the server sends it when it refused an update of
 * the client. The server does that only when the right goes away in the 20 ms in which it holds an update (G167 in
 * `FERROBASE-GAPS.md`), so a test cannot make the server send it. The frame: the kind, the 128 bits of the id, a `seq`
 * of 0 in 8 bytes, then the error as JSON.
 */
function refuseUpdate(documentId: string, code = 'refused_read_only', seq = 0): void {
    serverFrame(ERROR, documentId, code, seq)
}

/** The server removes the client from the document: the `closed` frame, for the codes that a test cannot cause. */
const closeByServer = (documentId: string, code: string) => serverFrame(CLOSED, documentId, code, 0)

function serverFrame(kind: number, documentId: string, code: string, seq: number): void {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
    let id = 0n
    for (const character of documentId) id = (id << 5n) | BigInt(alphabet.indexOf(character))
    const error = JSON.stringify({ code, message: 'refused' })
    const payload = new TextEncoder().encode(error)
    const frame = new Uint8Array(25 + payload.length)
    frame[0] = kind
    new DataView(frame.buffer).setBigUint64(1, id >> 64n)
    new DataView(frame.buffer).setBigUint64(9, id & 0xffff_ffff_ffff_ffffn)
    new DataView(frame.buffer).setBigUint64(17, BigInt(seq))
    frame.set(payload, 25)
    for (const socket of network.sockets) {
        if (socket.readyState !== RealSocket.OPEN) continue
        socket.dispatchEvent(new MessageEvent('message', { data: frame.buffer }))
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
    Object.assign(sent, { isUpdateLost: false, lostUpdates: 0, stateRequests: 0 })
    Object.assign(sent, { updates: 0, delayMs: 0 })
    received.acks = 0
    limits.maxTransferBytes = null
    useLostWorkStore.setState({ entries: [] })
    RealSocket = globalThis.WebSocket
    vi.stubGlobal('WebSocket', cuttableSocket())
    db = dbOf(member, server.url.replace('//127.0.0.1:', MEMBER_HOST))
})

afterEach(() => {
    cleanup()
    for (const close of opened.splice(0).reverse()) close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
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
    options?: DocumentRoomOptions
}

/** A part of a page that asks for the room of `documentId`. */
function mount(documentId: string | null, { db: of = db, isFocused = true, options }: Mount = {}) {
    const screen = { isFocused }
    const renders: Array<{ documentId: string | null; room: DocumentRoom }> = []
    const view = renderHook(
        ({ id }: { id: string | null }) => {
            const room = useDocumentRoom(id, options)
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
    await until(() => expect(first.room().isUnsaved).toBe(true))
    first.unmount()
    await pause(2_000)

    // The person comes back and finds the same edits
    const back = mount(body)
    expect(back.room().doc).toBe(doc)
    expect(textOf(back.room().doc)).toBe('typed offline')
    // A room that ends takes its presence away
    const ended = vi.fn()
    back.room().awareness?.on('destroy', ended)
    back.unmount()
    await pause(2_000)
    expect(ended).not.toHaveBeenCalled()

    network.isCut = false
    await until(() => expect(textOf(other.doc)).toBe('typed offline'))
    // With all saved, the room with no part ends
    await until(() => expect(ended).toHaveBeenCalled())
    const later = await mountSynced(body)
    expect(later.room().doc).not.toBe(doc)
})

test('edits that a closed connection drops never count as saved', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body)
    // The provider empties its batch before it says that it ends
    write(part.room().doc, 'lost')
    act(() => db.close())
    await until(() => expect(part.room().status).toBe('closed'))
    expect(part.room().isUnsaved).toBe(true)
    expect(part.room().hasPendingEdits()).toBe(true)
})

test('an edit after the last part left keeps the room', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const first = await mountSynced(body)
    const { doc } = first.room()
    cutNetwork()
    await until(() => expect(first.room().status).toBe('offline'))
    // With all saved, the room starts to leave. The editor can still give its last edit
    first.unmount()
    write(doc, 'the last words')
    await pause(2_000)

    const back = mount(body)
    expect(back.room().doc).toBe(doc)
    network.isCut = false
    await until(() => expect(textOf(other.doc)).toBe('the last words'))
})

test('typing on a slow network is never unsaved, and renders nothing', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    sent.delayMs = 150
    // The room takes this time for the age of the edits. It moves only with a letter, and a letter waits for the `ack`s
    // of all but the last two, so a slow machine cannot make an edit old
    let time = performance.now()
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    const before = part.renders.length
    const letters = 'abcdefghijklmnopqrstuvwxyzabcd'
    for (const letter of letters) {
        time += 110
        write(part.room().doc, letter)
        expect(part.room().hasPendingEdits()).toBe(true)
        // The speed of the typing
        await pause(110)
        await until(() => expect(received.acks).toBeGreaterThanOrEqual(sent.updates - 2))
    }
    await until(() => expect(textOf(other.doc)).toBe(letters))
    await until(() => expect(part.room().hasPendingEdits()).toBe(false))
    // With all saved, so no render of a late answer is missing
    expect(part.renders.length).toBe(before)
    expect(part.room().isUnsaved).toBe(false)
})

test('an edit that the server does not answer is unsaved after about a second', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body)
    expect(part.room().hasPendingEdits()).toBe(false)
    sent.isUpdateLost = true
    const start = performance.now()
    write(part.room().doc, 'lost')
    expect(part.room().hasPendingEdits()).toBe(true)
    expect(part.room().isUnsaved).toBe(false)

    await until(() => expect(part.room().isUnsaved).toBe(true))
    expect(performance.now() - start).toBeGreaterThanOrEqual(1_000)
    expect(part.room().status).toBe('synced')
})

test('an edit that stays unsaved stays so while the room sends it again', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body)
    sent.isUpdateLost = true
    write(part.room().doc, 'one')
    await until(() => expect(sent.lostUpdates).toBe(1))
    write(part.room().doc, 'two')
    await until(() => expect(sent.lostUpdates).toBe(2))
    await until(() => expect(part.room().isUnsaved).toBe(true))
    const before = part.renders.length

    // The server is busy: the provider asks for the state again, and sends both edits in one update
    refuseUpdate(body, 'server_busy', 1)
    await until(() => expect(sent.lostUpdates).toBe(3))
    // The next round, of the update that went out third. After its send, the state that the answer of the third send
    // can change is past
    refuseUpdate(body, 'server_busy', 3)
    await until(() => expect(sent.lostUpdates).toBe(4))

    expect(part.room().status).toBe('synced')
    expect(part.renders.slice(before).filter(({ room }) => !room.isUnsaved)).toEqual([])
    expect(part.room().isUnsaved).toBe(true)
})

test('an edit after the end of the room is unsaved', async () => {
    const { id, body } = await newPage()
    const part = await mountSynced(body)
    await change(id, { access: 'none' })
    await until(() => expect(part.room().status).toBe('closed'))
    expect(part.room().isUnsaved).toBe(false)

    act(() => write(part.room().doc, 'too late'))

    expect(part.room().isUnsaved).toBe(true)
    expect(part.room().hasPendingEdits()).toBe(true)
    const { doc } = part.room()
    part.unmount()
    // With no part, nothing listens to the document any more
    expect(doc?._observers.get('update')?.size ?? 0).toBe(0)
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

/** An edit of the room that does not reach the server, as one that it refuses. */
async function writeLostUpdate(part: ReturnType<typeof mount>, text: string): Promise<void> {
    sent.isUpdateLost = true
    write(part.room().doc, text)
    await until(() => expect(sent.lostUpdates).toBe(1))
    sent.isUpdateLost = false
}

test('an update that the server refused is sent again, with the right there', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    await writeLostUpdate(part, 'late')
    expect(part.room().hasPendingEdits()).toBe(true)

    refuseUpdate(body)
    await until(() => expect(textOf(other.doc)).toBe('late'))
    await until(() => expect(part.room().hasPendingEdits()).toBe(false))
    await until(() =>
        expect(part.room()).toMatchObject({ status: 'synced', reason: null, isUnsaved: false })
    )
    expect(textOf(other.doc)).toBe('late')
})

test('an update that the server refused for the right is sent when the right comes back', async () => {
    const { id, body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body)
    await writeLostUpdate(part, 'late')
    await change(id, { access: 'read' })
    await until(() => expect(part.room().status).toBe('readOnly'))

    const requests = sent.stateRequests
    refuseUpdate(body)
    // The room opens the document again, and the right is still gone
    await until(() => expect(sent.stateRequests).toBe(requests + 1))
    await until(() =>
        expect(part.room()).toMatchObject({ status: 'readOnly', reason: null, isUnsaved: true })
    )
    expect(textOf(other.doc)).toBe('')

    await change(id, { access: 'edit' })
    await until(() => expect(textOf(other.doc)).toBe('late'))
    await until(() => expect(part.room()).toMatchObject({ canEdit: true, isUnsaved: false }))
    expect(part.room().hasPendingEdits()).toBe(false)
    expect(textOf(other.doc)).toBe('late')
})

test('a room that the server ended is not given to a new part', async () => {
    const { id, body } = await newPage()
    const first = await mountSynced(body)
    await change(id, { access: 'none' })
    await until(() => expect(first.room().status).toBe('closed'))
    expect(first.room().error?.code).toBe('not_allowed')
    expect(first.room().canEdit).toBe(false)

    // What the owner writes now is not for the one who lost the right
    const other = await otherClient(body)
    write(other.doc, 'written later')
    await change(id, { access: 'edit' })
    const second = await mountSynced(body)
    expect(second.room().doc).not.toBe(first.room().doc)
    expect(second.room().error).toBeNull()
    await until(() => expect(textOf(second.room().doc)).toBe('written later'))
    expect(textOf(first.room().doc)).toBe('')
    expect(first.room().status).toBe('closed')
})

test('a room that cannot open says why', async () => {
    const part = mount('not-an-id')
    await until(() => expect(part.room().status).toBe('closed'))
    expect(part.room().error?.code).toBe('invalid_id')
})

test('an edit of a room that did not open is unsaved', async () => {
    const part = mount('not-an-id')
    await until(() => expect(part.room().status).toBe('closed'))

    act(() => write(part.room().doc, 'nowhere'))

    expect(part.room().hasPendingEdits()).toBe(true)
    expect(part.room().isUnsaved).toBe(true)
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

const copyOf = {
    title: 'A page',
    getCopy: (doc: Y.Doc) => ({
        bytes: new TextEncoder().encode(doc.getText('t').toString()),
        fileName: 'page.txt',
        mimeType: 'text/plain',
    }),
}

const copiedText = async (work: LostWorkRecord | null | undefined) =>
    new TextDecoder().decode((await work?.getCopy?.())?.bytes)

const lostEntries = () => useLostWorkStore.getState().entries

/** A write of a root that only server code can change: the server refuses the update for good. */
const writeRefused = (doc: Y.Doc | null) => doc?.getMap('locked').set('a', 1)

test('changes that the server refused stay for a copy, until the document opens again', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body, { options: copyOf })
    const second = await mountSynced(body)
    write(part.room().doc, 'kept. ')
    await until(() => expect(textOf(other.doc)).toBe('kept. '))
    const { doc: old, awareness: oldAwareness, openAgain } = part.room()
    // With nothing lost there is nothing to drop
    act(() => openAgain())
    expect(part.room().doc).toBe(old)

    act(() => {
        writeRefused(old)
    })
    await until(() => expect(part.room().lostWork?.problem).toBe('refused'))
    expect(part.room()).toMatchObject({ status: 'refused', canEdit: false, isUnsaved: true })
    expect(part.room().hasPendingEdits()).toBe(true)
    expect(second.room().lostWork).toMatchObject({ isOfThisRoom: true, title: 'A page' })
    expect(await copiedText(second.room().lostWork)).toBe('kept. ')
    const before = part.renders.length

    act(() => part.room().openAgain())
    await until(() => expect(part.room().status).toBe('synced'))
    await until(() => expect(second.room().status).toBe('synced'))
    const { doc, awareness, lostWork } = part.room()
    expect(doc).not.toBe(old)
    expect(awareness).not.toBe(oldAwareness)
    expect(second.room().doc).toBe(doc)
    expect(lostWork).toBeNull()
    expect(textOf(doc)).toBe('kept. ')
    expect(doc?.getMap('locked').size).toBe(0)
    // No render has a new document with the awareness or the lost work of the old one
    const mixed = part.renders
        .slice(before)
        .filter(
            ({ room }) =>
                room.awareness?.doc !== room.doc || (room.doc !== old && room.lostWork !== null)
        )
    expect(mixed).toEqual([])

    write(doc, 'new')
    await until(() => expect(textOf(other.doc)).toBe('kept. new'))
    expect(other.doc.getMap('locked').size).toBe(0)
    await until(() => expect(seenBy(other)).toHaveLength(1))
})

test('changes too large to send stay for a copy, until the document opens again', async () => {
    limits.maxTransferBytes = 2_000
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body, { options: copyOf })
    const old = part.room().doc
    const long = 'x'.repeat(5_000)

    write(old, long)
    await until(() => expect(part.room().lostWork?.problem).toBe('too_large'))
    expect(part.room()).toMatchObject({ status: 'readOnly', reason: 'too_large', canEdit: false })
    expect(await copiedText(part.room().lostWork)).toBe(long)

    act(() => part.room().openAgain())
    await until(() => expect(part.room().status).toBe('synced'))
    expect(part.room().doc).not.toBe(old)
    expect(part.room().lostWork).toBeNull()
    write(part.room().doc, 'short')
    await until(() => expect(textOf(other.doc)).toBe('short'))
})

/** An edit of the room that waits for the network. */
async function writeOffline(part: ReturnType<typeof mount>, text: string): Promise<void> {
    cutNetwork()
    await until(() => expect(part.room().status).toBe('offline'))
    write(part.room().doc, text)
}

test.each([
    ['the right to read goes away', (id: string) => change(id, { access: 'none' })],
    ['the document is deleted', (id: string) => outside(() => server.records.delete(PAGES, id))],
])('changes stay for a copy when %s', async (_name, end) => {
    const { id, body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'mine')
    expect(part.room().lostWork).toBeNull()

    await end(id)
    network.isCut = false

    await until(() => expect(part.room().status).toBe('closed'))
    expect(part.room().lostWork).toMatchObject({ problem: 'closed', isOfThisRoom: true })
    expect(await copiedText(part.room().lostWork)).toBe('mine')
    const { doc } = part.room()
    act(() => part.room().openAgain())
    expect(part.room().doc).toBe(doc)
})

test('a room with no part that ends keeps its changes for the notice of the shell', async () => {
    const { id, body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'left')
    await until(() => expect(part.room().isUnsaved).toBe(true))
    part.unmount()
    await change(id, { access: 'none' })
    network.isCut = false

    await until(() => expect(lostEntries()).toHaveLength(1))
    expect(lostEntries()[0]).toMatchObject({
        documentId: body,
        title: 'A page',
        problem: 'closed',
        isInFront: false,
        isHidden: false,
    })
    expect(await copiedText(lostEntries()[0])).toBe('left')

    // The person opens the document again: the page says it, and not the shell
    await change(id, { access: 'edit' })
    const back = await mountSynced(body)
    await until(() => expect(lostEntries()[0]?.isInFront).toBe(true))
    expect(back.room().lostWork).toMatchObject({ problem: 'closed', isOfThisRoom: false })
    expect(await copiedText(back.room().lostWork)).toBe('left')
    back.focus(false)
    await until(() => expect(lostEntries()[0]?.isInFront).toBe(false))

    act(() => back.room().lostWork?.dismiss())
    expect(lostEntries()).toEqual([])
    expect(back.room().lostWork).toBeNull()
})

test('a room with no part that can only read keeps its changes until it can edit', async () => {
    const { id, body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'later')
    part.unmount()
    await change(id, { access: 'read' })
    network.isCut = false
    await until(() => expect(lostEntries()[0]?.problem).toBe('read_only'))
    expect(lostEntries()[0]?.isInFront).toBe(false)

    // Dismiss ends the notice and not the changes
    act(() => lostEntries()[0]?.dismiss())
    expect(lostEntries()[0]?.isHidden).toBe(true)
    expect(textOf(other.doc)).toBe('')

    await change(id, { access: 'edit' })
    await until(() => expect(textOf(other.doc)).toBe('later'))
    await until(() => expect(lostEntries()).toEqual([]))
})

test('a dismissed notice comes back when the changes can never go out', async () => {
    const { id, body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'waits')
    part.unmount()
    await change(id, { access: 'read' })
    network.isCut = false
    await until(() => expect(lostEntries()[0]?.problem).toBe('read_only'))
    act(() => lostEntries()[0]?.dismiss())
    expect(lostEntries()[0]?.isHidden).toBe(true)

    await change(id, { access: 'none' })

    await until(() => expect(lostEntries()[0]?.problem).toBe('closed'))
    expect(lostEntries()[0]?.isHidden).toBe(false)
    expect(await copiedText(lostEntries()[0])).toBe('waits')
})

test('refused changes of a left room go with Dismiss, and the document opens clean', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body)
    act(() => {
        writeRefused(part.room().doc)
    })
    await until(() => expect(part.room().lostWork?.problem).toBe('refused'))
    // No `getCopy`, so there is no copy to offer
    expect(part.room().lostWork?.getCopy).toBeNull()
    const old = part.room().doc
    part.unmount()
    await until(() => expect(lostEntries()[0]?.isInFront).toBe(false))

    act(() => lostEntries()[0]?.dismiss())
    expect(lostEntries()).toEqual([])
    const back = await mountSynced(body)
    expect(back.room().doc).not.toBe(old)
    expect(back.room().doc?.getMap('locked').size).toBe(0)
})

test('a saved copy ends the notice of the shell, until the next change', async () => {
    const { id, body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'saved')
    await change(id, { access: 'none' })
    network.isCut = false
    await until(() => expect(part.room().lostWork?.problem).toBe('closed'))

    await copyFromPage(part)
    expect(part.room().lostWork).toMatchObject({ isCopied: true, isHidden: true })
    act(() => write(part.room().doc, ' more'))
    expect(part.room().lostWork).toMatchObject({ isCopied: false, isHidden: false })

    await copyFromPage(part)
    part.unmount()
    // The shell says nothing after the page went: the copy has all of it
    await until(() => expect(lostEntries()).toEqual([]))
})

/** As "Save a copy" of the page on web. */
async function copyFromPage(part: ReturnType<typeof mount>): Promise<void> {
    const work = part.room().lostWork
    await outside(async () => {
        await work?.getCopy?.()
    })
    act(() => work?.noteCopied('page'))
}

test('a copy does not count when an edit came while it was saved', async () => {
    const { id, body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeOffline(part, 'first')
    await change(id, { access: 'none' })
    network.isCut = false
    await until(() => expect(part.room().lostWork?.problem).toBe('closed'))

    const work = part.room().lostWork
    expect(await copiedText(work)).toBe('first')
    act(() => write(part.room().doc, ' second'))
    act(() => work?.noteCopied('page'))

    expect(part.room().lostWork).toMatchObject({ isCopied: false, isHidden: false })
})

test('two parts with other titles take no turns', async () => {
    const { body } = await newPage()
    const first = await mountSynced(body, { options: { title: 'One' } })
    const second = await mountSynced(body, { options: { ...copyOf, title: 'Two' } })

    act(() => {
        writeRefused(first.room().doc)
    })

    await until(() => expect(second.room().lostWork?.problem).toBe('refused'))
    expect(first.room().lostWork?.title).toBe('One')
    expect(second.room().lostWork?.title).toBe('One')
    // Only the second part gives a copy
    expect(first.room().lostWork?.getCopy).not.toBeNull()

    first.unmount()
    await until(() => expect(second.room().lostWork?.title).toBe('Two'))
    second.unmount()
    await until(() => expect(lostEntries()[0]?.isInFront).toBe(false))
    expect(lostEntries()[0]).toMatchObject({ title: 'Two' })
})

test('an end that says nothing of the document says only that it closed', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    await writeLostUpdate(part, 'unsent')

    act(() => closeByServer(body, 'too_many_documents'))

    await until(() => expect(part.room().lostWork?.problem).toBe('ended'))
    expect(part.room().error?.code).toBe('too_many_documents')
    expect(await copiedText(part.room().lostWork)).toBe('unsent')
})

test('a client that was too slow opens the document again and sends its edits', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body, { options: copyOf })
    const { doc } = part.room()
    await writeLostUpdate(part, 'slow')

    act(() => closeByServer(body, 'slow_client'))

    expect(part.room()).toMatchObject({ isUnsaved: true, lostWork: null })
    expect(part.room().hasPendingEdits()).toBe(true)
    await until(() => expect(textOf(other.doc)).toBe('slow'))
    await until(() => expect(part.room()).toMatchObject({ status: 'synced', isUnsaved: false }))
    expect(part.room().doc).toBe(doc)
    expect(lostEntries()).toEqual([])
})

test('an edit in the pause before the document opens again is not lost', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    const part = await mountSynced(body, { options: copyOf })
    // The first one opens again at once, and the second one after a pause
    act(() => closeByServer(body, 'slow_client'))
    await until(() => expect(part.room().status).toBe('synced'))
    act(() => closeByServer(body, 'slow_client'))
    expect(part.room().status).toBe('loading')

    write(part.room().doc, 'in the pause')
    cutNetwork()
    await until(() => expect(part.room().status).toBe('offline'))
    expect(part.room().hasPendingEdits()).toBe(true)
    part.unmount()
    // A room with all saved would end now
    await pause(2_000)

    network.isCut = false
    await until(() => expect(textOf(other.doc)).toBe('in the pause'))
    const back = await mountSynced(body)
    write(back.room().doc, '.')
    await until(() => expect(textOf(other.doc)).toBe('in the pause.'))
})

test('a second refusal after "Open again" is told too', async () => {
    const { body } = await newPage()
    const part = await mountSynced(body, { options: copyOf })
    for (const round of [1, 2]) {
        const { doc } = part.room()
        act(() => {
            writeRefused(doc)
        })
        await until(() => expect(part.room().lostWork?.problem, `round ${round}`).toBe('refused'))
        act(() => part.room().openAgain())
        await until(() => expect(part.room().status).toBe('synced'))
        expect(part.room().lostWork).toBeNull()
        expect(part.room().doc).not.toBe(doc)
    }
})

test('"Open again" without a connection gives a new document, which syncs later', async () => {
    const { body } = await newPage()
    const other = await otherClient(body)
    write(other.doc, 'of the server')
    const part = await mountSynced(body, { options: copyOf })
    const old = part.room().doc
    act(() => {
        writeRefused(old)
    })
    await until(() => expect(part.room().lostWork?.problem).toBe('refused'))
    cutNetwork()
    await until(() => expect(db.connection.status()).not.toBe('open'))

    act(() => part.room().openAgain())

    expect(part.room().doc).not.toBe(old)
    expect(part.room().lostWork).toBeNull()
    expect(textOf(part.room().doc)).toBe('')
    network.isCut = false
    await until(() => expect(part.room().status).toBe('synced'))
    await until(() => expect(textOf(part.room().doc)).toBe('of the server'))
    expect(part.room().doc?.getMap('locked').size).toBe(0)
})

test('a refused room goes to the new connection as refused', async () => {
    const first = await appDb()
    const shown = await sharedPage()
    const part = mountInApp(shown.body)
    await until(() => expect(part.room().status).toBe('synced'))
    const { doc } = part.room()
    act(() => {
        writeRefused(doc)
    })
    await until(() => expect(part.room().status).toBe('refused'))

    act(() => refuseVersion())
    await until(() => expect(first.connection.status()).toBe('stale'))
    expect(part.room()).toMatchObject({ status: 'refused', canEdit: false })
    const { stateRequests, updates } = sent
    act(() => reopenStaleDb())
    await until(() => expect(currentDb()).not.toBe(first))
    await until(() => expect(part.room().lostWork?.problem).toBe('refused'))
    expect(part.room()).toMatchObject({ status: 'refused', doc })

    act(() => part.room().openAgain())
    await until(() => expect(part.room().status).toBe('synced'))
    expect(part.room().lostWork).toBeNull()
    // The new connection never got the document that the server refused: the one request is that of the new document
    expect(sent.stateRequests).toBe(stateRequests + 1)
    expect(sent.updates).toBe(updates)
})

test('a room with a part and no edits goes over to the new connection with its document', async () => {
    const first = await appDb()
    const shown = await sharedPage()
    const part = mountInApp(shown.body)
    await until(() => expect(part.room().status).toBe('synced'))
    const { doc } = part.room()

    act(() => refuseVersion())
    await until(() => expect(first.connection.status()).toBe('stale'))
    act(() => reopenStaleDb())
    await until(() => expect(currentDb()).not.toBe(first))

    await until(() => expect(part.room().status).toBe('synced'))
    expect(part.room().doc).toBe(doc)
    expect(part.room().hasPendingEdits()).toBe(false)
    write(shown.other.doc, 'on the new one')
    await until(() => expect(textOf(part.room().doc)).toBe('on the new one'))
})

// The `Db` of the app, which follows the session, as `DataProvider` gives it
async function appDb(email = 'collaborator@tinycld.org'): Promise<Db> {
    setActiveServer(server.url.replace('//127.0.0.1:', MEMBER_HOST))
    await outside(async () => {
        await currentSession()?.auth.start()
        await currentSession()?.signIn(email, 'TestUser1234!')
    })
    const signedIn = currentDb()
    if (signedIn === null) throw new Error('a signed-in user has no Db')
    opened.push(() => setActiveServer(null))
    return signedIn
}

function mountInApp(documentId: string) {
    const renders: DocumentRoom[] = []
    function App({ children }: { children: ReactNode }) {
        const current = useSyncExternalStore(subscribeDb, currentDb, currentDb)
        return current === null ? null : createElement(DbProvider, { db: current }, children)
    }
    const view = renderHook(
        () => {
            const room = useDocumentRoom(documentId, copyOf)
            renders.push(room)
            return room
        },
        { wrapper: App }
    )
    return { ...view, renders, room: () => view.result.current }
}

/** The server tells the client that it refuses its version of the app, as before the close 4005. */
function refuseVersion(): void {
    const frame = JSON.stringify({ t: 'error', code: 'generation_changed', message: 'new' })
    for (const socket of network.sockets) {
        if (socket.readyState !== RealSocket.OPEN) continue
        socket.dispatchEvent(new MessageEvent('message', { data: frame }))
    }
}

const occurrences = (doc: Y.Doc, part: string) => (textOf(doc)?.split(part).length ?? 1) - 1

/** A page whose member of the seed can edit, with its owner at work. */
async function sharedPage() {
    const { id, body } = await newPage()
    return { id, body, other: await otherClient(body) }
}

test('changes go over to the new connection after a refused version, one time', async () => {
    const first = await appDb()
    const shown = await sharedPage()
    const left = await sharedPage()
    const part = mountInApp(shown.body)
    await until(() => expect(part.room().status).toBe('synced'))
    const leaving = mountInApp(left.body)
    await until(() => expect(leaving.room().status).toBe('synced'))
    const { doc } = part.room()
    // They do not reach the server before the refusal
    sent.isUpdateLost = true
    write(doc, 'before. ')
    write(leaving.room().doc, 'of the left page')
    await until(() => expect(sent.lostUpdates).toBe(2))
    leaving.unmount()

    act(() => refuseVersion())
    await until(() => expect(first.connection.status()).toBe('stale'))
    await until(() => expect(part.room().status).toBe('offline'))
    expect(part.room()).toMatchObject({ canEdit: true, isUnsaved: true, lostWork: null })
    write(doc, 'after.')
    expect(part.room().hasPendingEdits()).toBe(true)

    sent.isUpdateLost = false
    act(() => reopenStaleDb())
    await until(() => expect(currentDb()).not.toBe(first))
    await until(() => expect(textOf(shown.other.doc)).toBe('before. after.'))
    await until(() => expect(textOf(left.other.doc)).toBe('of the left page'))
    await until(() => expect(part.room()).toMatchObject({ status: 'synced', isUnsaved: false }))
    expect(part.room().doc).toBe(doc)
    expect(occurrences(shown.other.doc, 'before. ')).toBe(1)
    await until(() => expect(seenBy(shown.other)).toHaveLength(1))
    write(doc, ' Later.')
    await until(() => expect(textOf(shown.other.doc)).toBe('before. after. Later.'))
    expect(lostEntries()).toEqual([])
})

test.each([
    ['another user', () => appDb('user@tinycld.org')],
    ['a sign-out', () => outside(async () => currentSession()?.auth.signOut())],
    ['another server', async () => setActiveServer(null)],
])('nothing goes over to %s', async (_name, leave) => {
    await appDb()
    const shown = await sharedPage()
    const lost = await sharedPage()
    const part = mountInApp(shown.body)
    await until(() => expect(part.room().status).toBe('synced'))
    const ended = mountInApp(lost.body)
    await until(() => expect(ended.room().status).toBe('synced'))
    await change(lost.id, { access: 'none' })
    await until(() => expect(ended.room().status).toBe('closed'))
    act(() => write(ended.room().doc, 'lost'))
    expect(lostEntries()).toHaveLength(1)
    ended.unmount()
    sent.isUpdateLost = true
    write(part.room().doc, 'not for the next one')
    await until(() => expect(sent.lostUpdates).toBe(1))
    act(() => refuseVersion())
    await until(() => expect(part.room().status).toBe('offline'))
    sent.isUpdateLost = false

    await leave()

    expect(lostEntries()).toEqual([])
    act(() => reopenStaleDb())
    await appDb()
    const again = mountInApp(shown.body)
    await until(() => expect(again.room().status).toBe('synced'))
    expect(textOf(again.room().doc)).toBe('')
    write(shown.other.doc, 'only this')
    await until(() => expect(textOf(again.room().doc)).toBe('only this'))
    expect(textOf(shown.other.doc)).toBe('only this')
    expect(lostEntries()).toEqual([])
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
