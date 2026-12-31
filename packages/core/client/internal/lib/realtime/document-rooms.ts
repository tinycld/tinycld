// The rooms of the live documents: one for each connection and document, for all parts of the app that ask for it.
// `useDocumentRoom` is the way in.
import '@ferrobase/client/yjs'
import { type Connection, FerrobaseError } from '@ferrobase/client'
import type { ProviderStatus, ReadOnlyReason, YjsProvider } from '@ferrobase/client/yjs'
import { followPageAway } from '@tinycld/core/client/internal/lib/follow-page-away'
import { createGrowingPause } from '@tinycld/core/client/internal/lib/growing-pause'
import { log } from '@tinycld/core/client/lib/logger'
import type { RoomUser } from '@tinycld/core/client/lib/realtime/types'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

/** A room with no part stays this long, so that a new mount and a change of the screen do not leave and join again. */
const LEAVE_AFTER_MS = 1_000

/** With no `ack` for this time while edits wait, they are late. Typing alone never is: each letter brings an `ack`. */
const LATE_AFTER_MS = 1_000

// The provider has no event for an `ack` (G166 in `FERROBASE-GAPS.md`), so `pending` is read on a timer while edits wait
const UNSAVED_CHECK_MS = 250

/** The ends that are a normal part of the use: nobody must look into them. */
const EXPECTED_ENDS: ReadonlySet<string> = new Set([
    'closed',
    'not_allowed',
    'unknown_document',
    'other_user',
    'signed_out',
])

export interface RoomState {
    status: ProviderStatus
    reason: ReadOnlyReason
    error: FerrobaseError | null
    canEdit: boolean
    /** An edit is late: see `DocumentRoom` */
    isUnsaved: boolean
}

export const LOADING: RoomState = {
    status: 'loading',
    reason: null,
    error: null,
    canEdit: false,
    isUnsaved: false,
}

/** The place of one part of the app in a room. */
export interface Seat {
    /** The user that the part shows to the others, or null while it is not in front. */
    show(user: RoomUser | null): void
    leave(): void
    readonly isLeft: boolean
}

type Presence = Record<string, unknown>

const rooms = new WeakMap<Connection, Map<string, DocumentRoomLink>>()

export class DocumentRoomLink {
    readonly doc = new Y.Doc()
    readonly awareness = new Awareness(this.doc)
    private provider: YjsProvider | null = null
    private stopProvider = () => {}
    private state = LOADING
    private readonly listeners = new Set<() => void>()
    private readonly users = new Map<Seat, RoomUser | null>()
    private isPageAway = false
    // The presence of this client while nobody shows it
    private presence: Presence = {}
    // A provider that the room closed had edits with no `ack`. The new one does not count them
    private hasEarlierEdits = false
    // The server has not said that it has all edits of this client
    private hasEdits = false
    // The `ack`s come in order, so a `pending` below the one of the read before says that the server takes edits
    private lastPending = 0
    private progressAt = 0
    private isEnded = false
    private checkTimer: ReturnType<typeof setTimeout> | undefined
    private leaveTimer: ReturnType<typeof setTimeout> | undefined
    private reopenTimer: ReturnType<typeof setTimeout> | undefined
    private readonly reopenPause = createGrowingPause()
    private hasReopened = false
    private stopFollowingPage = () => {}

    constructor(
        readonly connection: Connection,
        readonly documentId: string
    ) {
        this.awareness.setLocalState(null)
        try {
            this.open()
        } catch (error) {
            if (!(error instanceof FerrobaseError)) throw error
            this.end(error)
            return
        }
        this.stopFollowingPage = followPageAway(isAway => {
            this.isPageAway = isAway
            this.showPresence()
        })
        // Before an edit adds to `pending`, so that an `ack` since the last read shows
        this.doc.on('beforeTransaction', this.readProgress)
        this.doc.on('update', this.noteUpdate)
        // After each listener of `update`, also the one of the provider, which counts the edit
        this.doc.on('afterAllTransactions', this.readProgress)
    }

    get hasEnded(): boolean {
        return this.isEnded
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
            show: user => {
                if (isLeft) return
                this.users.set(seat, user)
                this.showPresenceSoon()
            },
            leave: () => {
                isLeft = true
                this.users.delete(seat)
                if (this.isEnded && this.users.size === 0) this.doc.off('update', this.noteUpdate)
                this.showPresenceSoon()
                this.leaveWhenUnused()
            },
            get isLeft() {
                return isLeft
            },
        }
        this.users.set(seat, null)
        return seat
    }

    private open(): void {
        const { doc, awareness } = this
        const provider = this.connection.yjs.open(this.documentId, doc, { awareness })
        const offStatus = provider.on('status', () => this.follow(provider))
        const offClosed = provider.on('closed', error => this.end(error))
        this.provider = provider
        this.stopProvider = () => {
            offStatus()
            offClosed()
            provider.close()
        }
        this.follow(provider)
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
        if (reason !== 'reopen') return
        const wait = this.hasReopened ? this.reopenPause.take() : 0
        this.reopenTimer = setTimeout(() => this.reopen(), wait)
    }

    private forgetReopen(): void {
        this.hasReopened = false
        this.reopenPause.reset()
    }

    private reopen(): void {
        this.hasReopened = true
        this.hasEarlierEdits ||= (this.provider?.pending ?? 0) > 0
        this.stopProvider()
        // The room left this client out with its clock plus one. The others take the state again only with a later clock
        const mine = this.awareness.getLocalState()
        if (mine !== null) this.setPresence(mine)
        try {
            this.open()
        } catch (error) {
            if (!(error instanceof FerrobaseError)) throw error
            this.end(error)
        }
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
        const isSavedNow = canBeSaved && this.hasEdits && !this.hasPendingEdits()
        if (isSavedNow) this.hasEdits = false
        // Late edits stay late until all are saved: the provider also counts fewer when it only sends them again, and
        // the text must not go and come while the server refuses each update
        const isLate =
            this.state.isUnsaved ||
            status !== 'synced' ||
            performance.now() - this.progressAt >= LATE_AFTER_MS
        this.set({ ...change, isUnsaved: this.hasEdits && isLate })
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

    // A room with edits that the server does not have stays: without it, a move to another page drops them
    private leaveWhenUnused(): void {
        clearTimeout(this.leaveTimer)
        if (this.isEnded || this.users.size > 0 || this.hasEdits) return
        this.leaveTimer = setTimeout(() => {
            // A part or an edit can have come meanwhile
            if (this.users.size > 0 || this.hasEdits) return
            this.stopProvider()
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
        const ofConnection = rooms.get(this.connection)
        if (ofConnection?.get(this.documentId) === this) ofConnection.delete(this.documentId)
        if (error !== null && !EXPECTED_ENDS.has(error.code)) {
            log.warn('core.realtime.room', 'a document room ended', { code: error.code })
        }
    }

    // After the other changes of this turn, so that a new mount does not take the user away and put them back
    private showPresenceSoon(): void {
        queueMicrotask(() => this.showPresence())
    }

    private showPresence(): void {
        if (this.isEnded) return
        const shown = this.isPageAway ? undefined : [...this.users.values()].find(user => user)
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

/** The open room of `documentId`, if there is one. It does not hold it. */
export function findRoom(connection: Connection, documentId: string): DocumentRoomLink | undefined {
    return rooms.get(connection)?.get(documentId)
}

/** The room of `documentId`, a new one when none is open, with a seat in it. */
export function holdRoom(
    connection: Connection,
    documentId: string
): { room: DocumentRoomLink; seat: Seat } {
    let room = findRoom(connection, documentId)
    if (room === undefined) {
        room = new DocumentRoomLink(connection, documentId)
        const ofConnection = rooms.get(connection) ?? new Map<string, DocumentRoomLink>()
        rooms.set(connection, ofConnection)
        // A room that did not open is for its caller only, and the next one tries again
        if (!room.hasEnded) ofConnection.set(documentId, room)
    }
    return { room, seat: room.hold() }
}
