// The rooms of the live documents: one for each connection and document, for all parts of the app that ask for it.
// `useDocumentRoom` is the way in.
import '@ferrobase/client/yjs'
import { type Connection, FerrobaseError } from '@ferrobase/client'
import type { ProviderStatus, ReadOnlyReason, YjsProvider } from '@ferrobase/client/yjs'
import { followPageAway } from '@tinycld/core/client/internal/lib/follow-page-away'
import { createGrowingPause } from '@tinycld/core/client/internal/lib/growing-pause'
import {
    putLostWork,
    removeLostWork,
} from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import { onDbReplaced } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import type {
    DocumentCopy,
    DocumentRoomOptions,
    LostWorkProblem,
    RoomUser,
} from '@tinycld/core/client/lib/realtime/types'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

/** A room with no part stays this long, so that a new mount and a change of the screen do not leave and join again. */
const LEAVE_AFTER_MS = 1_000

/** With no `ack` for this time while edits wait, they are late. Typing alone never is: each letter brings an `ack`. */
const LATE_AFTER_MS = 1_000

// The provider has no event for an `ack` (G166 in `FERROBASE-GAPS.md`), so `pending` is read on a timer while edits wait
const UNSAVED_CHECK_MS = 250

/** The ends that the app or its user caused. The changes of such a room are not for a notice. */
const OWN_ENDS: ReadonlySet<string> = new Set([
    'closed',
    'signed_out',
    'other_user',
    'user_changed',
])

/** The ends that are a normal part of the use: nobody must look into them. */
const EXPECTED_ENDS: ReadonlySet<string> = new Set([...OWN_ENDS, 'not_allowed', 'unknown_document'])

/** The ends that say that the document is gone for this user. */
const GONE_ENDS: ReadonlySet<string> = new Set(['not_allowed', 'unknown_document'])

/** The server did not get the `ack`s of its chunks in time. The document opens again with the same doc. */
const isSlowClient = (error: FerrobaseError) => error.code === 'slow_client'

/** The server refused the version of the app. The connection stops, and the app can make a new one. */
const isRefusedVersion = (error: FerrobaseError) => error.code === 'generation_changed'

export interface RoomState {
    doc: Y.Doc | null
    awareness: Awareness | null
    status: ProviderStatus
    reason: ReadOnlyReason
    error: FerrobaseError | null
    canEdit: boolean
    /** An edit is late: see `DocumentRoom` */
    isUnsaved: boolean
}

export const LOADING: RoomState = {
    doc: null,
    awareness: null,
    status: 'loading',
    reason: null,
    error: null,
    canEdit: false,
    isUnsaved: false,
}

/** The place of one part of the app in a room. */
export interface Seat {
    /**
     * `isInFront`: the page of the part has the focus. `user`: the user that the part shows to the others then, or null
     * until the name is known.
     */
    show(user: RoomUser | null, isInFront: boolean): void
    /** What the notice about lost work needs of the part. A part that gives nothing takes nothing away. */
    describe(options: DocumentRoomOptions): void
    leave(): void
    readonly isLeft: boolean
}

type Presence = Record<string, unknown>

interface Sitter extends DocumentRoomOptions {
    user: RoomUser | null
    isInFront: boolean
}

// Each room that is open, and each that ended and still has a part or changes to tell of
const rooms = new Map<Connection, Set<DocumentRoomLink>>()

function roomsOf(connection: Connection): Set<DocumentRoomLink> {
    const found = rooms.get(connection) ?? new Set<DocumentRoomLink>()
    rooms.set(connection, found)
    return found
}

function forgetRoom(room: DocumentRoomLink): void {
    const found = rooms.get(room.connection)
    found?.delete(room)
    // A key of a connection that is over would hold it in memory
    if (found?.size === 0) rooms.delete(room.connection)
}

let made = 0

export class DocumentRoomLink {
    readonly id = ++made
    private doc = new Y.Doc()
    private awareness = new Awareness(this.doc)
    private provider: YjsProvider | null = null
    private stopProvider = () => {}
    private state: RoomState = { ...LOADING, doc: this.doc, awareness: this.awareness }
    private readonly listeners = new Set<() => void>()
    private readonly users = new Map<Seat, Sitter>()
    private isPageAway = false
    // The presence of this client while nobody shows it
    private presence: Presence = {}
    // Edits from before this provider opened, which its `pending` does not count: see `open`
    private hasEarlierEdits = false
    // The server has not said that it has all edits of this client
    private hasEdits = false
    // The `ack`s come in order, so a `pending` below the one of the read before says that the server takes edits
    private lastPending = 0
    private progressAt = 0
    private isEnded = false
    private isDropped = false
    private hasOpened = false
    private checkTimer: ReturnType<typeof setTimeout> | undefined
    private leaveTimer: ReturnType<typeof setTimeout> | undefined
    private reopenTimer: ReturnType<typeof setTimeout> | undefined
    private readonly reopenPause = createGrowingPause()
    private hasReopened = false
    private stopFollowingPage = () => {}
    private title: string | undefined
    private makeCopy: DocumentRoomOptions['getCopy']
    // Why the server does not take the changes, and what the user did about it
    private problem: LostWorkProblem | null = null
    private isCopied = false
    private isHidden = false
    // The edits of this client, and their number at the start of the last copy
    private edits = 0
    private copiedEdits = 0

    constructor(
        public connection: Connection,
        readonly documentId: string
    ) {
        this.awareness.setLocalState(null)
        this.stopFollowingPage = followPageAway(isAway => {
            this.isPageAway = isAway
            this.showPresence()
        })
        this.followDoc()
        this.open()
    }

    get hasEnded(): boolean {
        return this.isEnded
    }

    /** True for a room that a new connection of the same user must take over. */
    get goesOver(): boolean {
        return this.hasEdits || (!this.isEnded && this.users.size > 0)
    }

    readonly getState = (): RoomState => this.state

    /** True when the server does not have all edits, exact at the call. */
    readonly hasPendingEdits = (): boolean => {
        // A provider that ended dropped its edits, so its `pending` says nothing
        if (this.isEnded || this.provider === null) return this.hasEdits
        return this.provider.pending > 0 || this.hasEarlierEdits
    }

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    hold(): Seat {
        clearTimeout(this.leaveTimer)
        // A room that ended listens again for the part: see `end`
        if (this.isEnded) this.doc.on('update', this.noteUpdate)
        let isLeft = false
        const seat: Seat = {
            show: (user, isInFront) => {
                if (isLeft) return
                this.users.set(seat, { ...this.users.get(seat), user, isInFront })
                this.showSoon()
            },
            describe: ({ title, getCopy }) => {
                const sitter = this.users.get(seat)
                if (isLeft || sitter === undefined) return
                sitter.title = title ?? sitter.title
                sitter.getCopy = getCopy ?? sitter.getCopy
                this.readDescription()
                this.tellLostWork()
            },
            leave: () => {
                isLeft = true
                this.users.delete(seat)
                this.readDescription()
                if (this.isEnded && this.users.size === 0) this.doc.off('update', this.noteUpdate)
                this.showSoon()
                this.leaveWhenUnused()
                this.forgetWhenUnused()
            },
            get isLeft() {
                return isLeft
            },
        }
        this.users.set(seat, { user: null, isInFront: false })
        return seat
    }

    // The title and the copy of the first part that gives one, so that two parts that differ do not take turns. With no
    // such part, those of before stay
    private readDescription(): void {
        const sitters = [...this.users.values()]
        this.title = sitters.find(sitter => sitter.title !== undefined)?.title ?? this.title
        this.makeCopy =
            sitters.find(sitter => sitter.getCopy !== undefined)?.getCopy ?? this.makeCopy
    }

    /**
     * Drops the changes that the server does not take, and opens the document again. The new document and awareness are
     * in one new state, so no render has one of each. The old document never gets a provider again.
     */
    readonly openAgain = (): void => {
        const { problem } = this
        if (this.isEnded || (problem !== 'refused' && problem !== 'too_large')) return
        // Before the provider closes, so that it does not keep the changes again
        if (problem === 'refused') this.discardRefused()
        this.closeProvider()
        this.stopFollowingDoc()
        clearTimeout(this.checkTimer)
        clearTimeout(this.reopenTimer)
        this.checkTimer = undefined
        this.forgetReopen()
        const old = this.awareness
        this.presence = old.getLocalState() ?? this.presence
        this.doc = new Y.Doc()
        this.awareness = new Awareness(this.doc)
        this.awareness.setLocalState(null)
        this.hasEdits = false
        this.lastPending = 0
        this.followDoc()
        this.set({ ...LOADING, doc: this.doc, awareness: this.awareness })
        this.tellLostWork()
        this.open()
        this.showPresence()
        old.destroy()
    }

    /** The connection of the same user that takes the place of the old one. The same doc sends its changes there. */
    moveTo(connection: Connection): void {
        this.connection = connection
        roomsOf(connection).add(this)
        // The server refused these changes for good, so they do not go out again
        if (this.isEnded || this.state.status === 'refused') {
            this.tellLostWork()
            this.forgetWhenUnused()
            return
        }
        clearTimeout(this.reopenTimer)
        this.closeProvider()
        const mine = this.awareness.getLocalState()
        if (mine !== null) this.setPresence(mine)
        this.open()
    }

    /** The user of the connection is gone: nothing of the room stays, and nothing of it shows again. */
    drop(): void {
        this.isDropped = true
        this.closeProvider()
        this.end(null)
        this.tellLostWork()
    }

    private followDoc(): void {
        // Before an edit adds to `pending`, so that an `ack` since the last read shows
        this.doc.on('beforeTransaction', this.readProgress)
        this.doc.on('update', this.noteUpdate)
        // After each listener of `update`, also the one of the provider, which counts the edit
        this.doc.on('afterAllTransactions', this.readProgress)
    }

    private stopFollowingDoc(): void {
        this.doc.off('beforeTransaction', this.readProgress)
        this.doc.off('update', this.noteUpdate)
        this.doc.off('afterAllTransactions', this.readProgress)
    }

    private open(): void {
        const { doc, awareness } = this
        // Read now and not when the provider before it went: an edit can come in between
        this.hasEarlierEdits = this.hasEdits
        let provider: YjsProvider
        try {
            provider = this.connection.yjs.open(this.documentId, doc, { awareness })
        } catch (error) {
            if (!(error instanceof FerrobaseError)) throw error
            this.lose(error)
            return
        }
        this.hasOpened = true
        const offStatus = provider.on('status', () => this.follow(provider))
        const offClosed = provider.on('closed', error => this.lose(error))
        this.provider = provider
        this.stopProvider = () => {
            offStatus()
            offClosed()
            provider.close()
        }
        this.follow(provider)
    }

    private closeProvider(): void {
        this.stopProvider()
        this.stopProvider = () => {}
        this.provider = null
    }

    private discardRefused(): void {
        this.connection.yjs
            .discard(this.documentId)
            .catch((error: unknown) => log.error('core.realtime.discard', error))
    }

    /** The server or the connection ended the provider, or did not open one. */
    private lose(error: FerrobaseError): void {
        if (isSlowClient(error)) {
            // The provider dropped its batch, but the doc has each edit, and the sync of a new one sends them
            log.warn('core.realtime.room', 'a document room opens again', { code: error.code })
            this.closeProvider()
            this.publish({ status: 'loading', reason: null })
            this.scheduleReopen()
            return
        }
        if (!isRefusedVersion(error)) {
            this.end(error)
            return
        }
        // The room waits for the new connection with its document: see `moveTo`
        this.closeProvider()
        clearTimeout(this.reopenTimer)
        clearTimeout(this.checkTimer)
        this.checkTimer = undefined
        this.publish(this.state.status === 'refused' ? {} : { status: 'offline', reason: null })
    }

    private follow(provider: YjsProvider): void {
        const { status, reason } = provider
        // The `closed` event follows, with the reason
        if (status === 'closed') return
        if (status === 'synced') this.hasEarlierEdits = false
        let { canEdit } = this.state
        if (status === 'synced') canEdit = true
        if (status === 'readOnly' || status === 'refused') canEdit = false
        // At a change of the status the provider counts its edits anew, so a lower number is no `ack` here
        this.lastPending = provider.pending
        this.publish({ status, reason, canEdit })
        this.planReopen(reason)
    }

    // The server refused an update because the right to write was gone. It takes no more of this provider, also when the
    // right comes back, so the document opens again. The doc keeps the edit, and the new sync sends it.
    private planReopen(reason: ReadOnlyReason): void {
        clearTimeout(this.reopenTimer)
        if (reason === 'reopen') this.scheduleReopen()
    }

    private scheduleReopen(): void {
        clearTimeout(this.reopenTimer)
        const wait = this.hasReopened ? this.reopenPause.take() : 0
        this.reopenTimer = setTimeout(() => this.reopen(), wait)
    }

    private forgetReopen(): void {
        this.hasReopened = false
        this.reopenPause.reset()
    }

    private reopen(): void {
        this.hasReopened = true
        this.closeProvider()
        // The room left this client out with its clock plus one. The others take the state again only with a later clock
        const mine = this.awareness.getLocalState()
        if (mine !== null) this.setPresence(mine)
        this.open()
    }

    private readonly noteUpdate = (_update: Uint8Array, origin: unknown): void => {
        // The updates of the server have the provider as their origin. With no provider, also an edit with no origin is
        // one of this client
        if (this.provider !== null && origin === this.provider) return
        // Also after the last part left, when the room is about to end
        clearTimeout(this.leaveTimer)
        if (!this.hasEdits) this.progressAt = performance.now()
        // The provider may not have counted the edit yet, so this publish must not read `pending`
        this.hasEdits = true
        // A copy of before does not have this edit
        this.edits++
        this.isCopied = false
        this.isHidden = false
        this.publish({}, false)
    }

    private readonly readProgress = (): void => {
        const { provider } = this
        if (provider === null || this.isEnded || !this.hasEdits) return
        const { pending } = provider
        if (pending < this.lastPending) this.progressAt = performance.now()
        this.lastPending = pending
        this.publish()
    }

    // The one place that says whether the edits are saved or late
    private publish(change: Partial<RoomState> = {}, canBeSaved = true): void {
        const status = change.status ?? this.state.status
        const isSavedNow =
            canBeSaved && status !== 'refused' && this.hasEdits && !this.hasPendingEdits()
        if (isSavedNow) this.hasEdits = false
        // Late edits stay late until all are saved: the provider also counts fewer when it only sends them again, and
        // the text must not go and come while the server refuses each update
        const isLate =
            this.state.isUnsaved ||
            status !== 'synced' ||
            performance.now() - this.progressAt >= LATE_AFTER_MS
        this.set({ ...change, isUnsaved: this.hasEdits && isLate })
        this.tellLostWork()
        if (this.hasEdits) this.checkLater()
        if (!isSavedNow) return
        clearTimeout(this.checkTimer)
        this.checkTimer = undefined
        if (status === 'synced') this.forgetReopen()
        this.leaveWhenUnused()
    }

    private checkLater(): void {
        if (this.checkTimer !== undefined || this.isEnded) return
        this.checkTimer = setTimeout(() => {
            this.checkTimer = undefined
            this.readProgress()
        }, UNSAVED_CHECK_MS)
    }

    private set(change: Partial<RoomState>): void {
        const next = { ...this.state, ...change }
        const keys = Object.keys(next) as Array<keyof RoomState>
        if (keys.every(key => next[key] === this.state[key])) return
        this.state = next
        for (const listener of [...this.listeners]) listener()
    }

    // Why the server does not take the edits, from the state. Null when it takes them
    private findProblem(): LostWorkProblem | null {
        if (!this.hasEdits || this.isDropped) return null
        const { status, reason, error, isUnsaved } = this.state
        if (status === 'closed') {
            const isLost = this.hasOpened && error !== null && !OWN_ENDS.has(error.code)
            if (!isLost) return null
            return GONE_ENDS.has(error.code) ? 'closed' : 'ended'
        }
        if (status === 'refused') return 'refused'
        if (status === 'synced') return null
        if (status === 'readOnly' && reason !== 'reopen') {
            if (reason === 'too_large') return 'too_large'
            return isUnsaved ? 'read_only' : null
        }
        // Offline, or the document opens again: what was so before stays so
        return this.problem
    }

    private tellLostWork(): void {
        const problem = this.findProblem()
        // What the user dismissed was another thing: with no copy, the new one must show
        if (problem !== this.problem && !this.isCopied) this.isHidden = false
        this.problem = problem
        if (problem === null) {
            this.isCopied = false
            this.isHidden = false
            removeLostWork(this.id)
            return
        }
        putLostWork({
            id: this.id,
            connection: this.connection,
            documentId: this.documentId,
            title: this.title,
            problem,
            isCopied: this.isCopied,
            isHidden: this.isHidden,
            isInFront: this.isInFront(),
            getCopy: this.makeCopy === undefined ? null : this.copy,
            noteCopied: this.noteCopied,
            dismiss: this.dismiss,
        })
    }

    private readonly copy = async (): Promise<DocumentCopy> => {
        if (this.makeCopy === undefined) throw new Error('the room has no getCopy')
        this.copiedEdits = this.edits
        return this.makeCopy(this.doc)
    }

    private readonly noteCopied = (from: 'page' | 'shell'): void => {
        // An edit came while the copy was made or saved, so the file can be without it
        if (this.edits !== this.copiedEdits) return
        this.isCopied = true
        this.isHidden ||= from === 'page'
        this.tellLostWork()
        this.forgetWhenUnused()
    }

    private readonly dismiss = (): void => {
        const { problem, isEnded } = this
        const isForGood = problem === 'refused' || problem === 'too_large'
        // Changes that can still go out stay, and so does a room that a part of the app has
        if (!isEnded && (!isForGood || this.users.size > 0)) {
            this.isHidden = true
            this.tellLostWork()
            return
        }
        if (!isEnded && problem === 'refused') this.discardRefused()
        this.hasEdits = false
        this.closeProvider()
        this.end(null)
        this.tellLostWork()
        this.forgetWhenUnused()
    }

    // True while a page in front has the document, in this room or in another one
    private isInFront(): boolean {
        return [...(rooms.get(this.connection) ?? [])].some(
            room =>
                room.documentId === this.documentId &&
                [...room.users.values()].some(sitter => sitter.isInFront)
        )
    }

    // A room with edits that the server does not have stays: without it, a move to another page drops them
    private leaveWhenUnused(): void {
        clearTimeout(this.leaveTimer)
        if (this.isEnded || this.users.size > 0 || this.hasEdits) return
        this.leaveTimer = setTimeout(() => {
            // A part or an edit can have come meanwhile
            if (this.users.size > 0 || this.hasEdits) return
            this.closeProvider()
            this.end(null)
        }, LEAVE_AFTER_MS)
    }

    private end(error: FerrobaseError | null): void {
        if (this.isEnded) return
        // An end never makes an edit saved: a provider that ends drops its batch, so its `pending` says nothing then
        const isUnsaved = this.hasEdits
        this.set({ status: 'closed', reason: null, error, canEdit: false, isUnsaved })
        this.isEnded = true
        clearTimeout(this.checkTimer)
        clearTimeout(this.leaveTimer)
        clearTimeout(this.reopenTimer)
        this.stopFollowingPage()
        this.doc.off('beforeTransaction', this.readProgress)
        // While a part has the document, an edit of it is still noted: nothing saves it any more
        if (this.users.size === 0) this.doc.off('update', this.noteUpdate)
        this.doc.off('afterAllTransactions', this.readProgress)
        // It has a timer of its own
        this.awareness.destroy()
        this.tellLostWork()
        this.forgetWhenUnused()
        if (error !== null && !EXPECTED_ENDS.has(error.code)) {
            log.warn('core.realtime.room', 'a document room ended', { code: error.code })
        }
    }

    private forgetWhenUnused(): void {
        if (!this.isEnded || this.users.size > 0) return
        // With a copy saved and no part, nothing is left to tell of
        if (this.isCopied) {
            this.hasEdits = false
            this.tellLostWork()
        }
        if (this.problem === null) forgetRoom(this)
    }

    // After the other changes of this turn, so that a new mount does not take the user away and put them back
    private showSoon(): void {
        queueMicrotask(() => {
            this.showPresence()
            // The pages in front changed, also for the other rooms of the document
            for (const room of rooms.get(this.connection) ?? []) {
                if (room.documentId === this.documentId) room.tellLostWork()
            }
        })
    }

    private showPresence(): void {
        if (this.isEnded) return
        const front = [...this.users.values()].find(sitter => sitter.isInFront && sitter.user)
        const shown = this.isPageAway ? undefined : front?.user
        const mine = this.awareness.getLocalState()
        if (!shown) {
            if (mine === null) return
            this.presence = mine
            this.awareness.setLocalState(null)
            return
        }
        if (mine === null) {
            this.setPresence({ ...this.presence, user: shown })
        } else if (!isSameUser(mine.user, shown)) {
            this.awareness.setLocalStateField('user', shown)
        }
    }

    // Two times, for a clock that is past the one of a leave that the server made for this client
    private setPresence(state: Presence): void {
        this.awareness.setLocalState(state)
        this.awareness.setLocalState(state)
    }
}

const isSameUser = (a: Partial<RoomUser> | undefined, b: RoomUser) =>
    a?.id === b.id && a.name === b.name && a.color === b.color

// A new connection of the same user takes each open room with a part, and each room with changes that the server does
// not have. In each other case, the rooms of the old one go, with their changes: no work of a user ever shows for
// another one.
onDbReplaced((from, to) => {
    const old = [...(rooms.get(from) ?? [])]
    rooms.delete(from)
    for (const room of old) {
        if (to !== null && room.goesOver) room.moveTo(to)
        else room.drop()
    }
})

/** The open room of `documentId`, if there is one. It does not hold it. */
export function findRoom(connection: Connection, documentId: string): DocumentRoomLink | undefined {
    for (const room of rooms.get(connection) ?? []) {
        if (room.documentId === documentId && !room.hasEnded) return room
    }
    return undefined
}

/** The room of `documentId`, a new one when none is open, with a seat in it. */
export function holdRoom(
    connection: Connection,
    documentId: string
): { room: DocumentRoomLink; seat: Seat } {
    let room = findRoom(connection, documentId)
    if (room === undefined) {
        room = new DocumentRoomLink(connection, documentId)
        roomsOf(connection).add(room)
    }
    return { room, seat: room.hold() }
}
