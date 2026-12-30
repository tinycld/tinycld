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

// The provider has no event for an `ack` (G166 in `FERROBASE-GAPS.md`), so `pending` is read on a timer while it is not 0.
const UNSAVED_CHECK_MS = 400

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
    isSaved: boolean
}

export const LOADING: RoomState = {
    status: 'loading',
    reason: null,
    error: null,
    canEdit: false,
    isSaved: true,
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
        this.doc.on('update', this.noteUpdate)
    }

    get hasEnded(): boolean {
        return this.isEnded
    }

    readonly getState = (): RoomState => this.state

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    hold(): Seat {
        clearTimeout(this.leaveTimer)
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
        const isSaved = provider.pending === 0 && !this.hasEarlierEdits
        if (isSaved && status === 'synced') this.forgetReopen()
        this.set({ status, reason, canEdit, isSaved })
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

    // Only to "not saved": a flip back at each `ack` would render once for each letter. The timer flips it back.
    private readonly noteUpdate = (_update: Uint8Array, origin: unknown): void => {
        // The updates of the server have the provider as their origin
        if (origin === this.provider) return
        // Also after the last part left, when the room is about to end
        clearTimeout(this.leaveTimer)
        this.set({ isSaved: false })
    }

    private checkSaved(): void {
        clearTimeout(this.checkTimer)
        if (this.state.isSaved || this.isEnded) return
        this.checkTimer = setTimeout(() => {
            const isSaved = this.provider?.pending === 0 && !this.hasEarlierEdits
            if (!isSaved) return this.checkSaved()
            if (this.state.status === 'synced') this.forgetReopen()
            this.set({ isSaved })
        }, UNSAVED_CHECK_MS)
    }

    private set(change: Partial<RoomState>): void {
        const next = { ...this.state, ...change }
        const keys = Object.keys(next) as Array<keyof RoomState>
        if (keys.every(key => next[key] === this.state[key])) return
        const wasSaved = this.state.isSaved
        this.state = next
        if (wasSaved && !next.isSaved) this.checkSaved()
        if (next.isSaved) {
            clearTimeout(this.checkTimer)
            if (!wasSaved) this.leaveWhenUnused()
        }
        for (const listener of [...this.listeners]) listener()
    }

    // A room with edits that the server does not have stays: without it, a move to another page drops them
    private leaveWhenUnused(): void {
        clearTimeout(this.leaveTimer)
        if (this.isEnded || this.users.size > 0 || !this.state.isSaved) return
        this.leaveTimer = setTimeout(() => {
            // A part or an edit can have come meanwhile
            if (this.users.size > 0 || !this.state.isSaved) return
            this.stopProvider()
            this.end(null)
        }, LEAVE_AFTER_MS)
    }

    private end(error: FerrobaseError | null): void {
        if (this.isEnded) return
        // An end never makes an edit saved: a provider that ends drops its batch, so its `pending` says nothing then
        const { isSaved } = this.state
        this.set({ status: 'closed', reason: null, error, canEdit: false, isSaved })
        this.isEnded = true
        clearTimeout(this.checkTimer)
        clearTimeout(this.leaveTimer)
        clearTimeout(this.reopenTimer)
        this.stopFollowingPage()
        this.doc.off('update', this.noteUpdate)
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
