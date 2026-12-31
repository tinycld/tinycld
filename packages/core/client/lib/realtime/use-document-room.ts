import {
    findRoom,
    holdRoom,
    LOADING,
    type Seat,
} from '@tinycld/core/client/internal/lib/realtime/document-rooms'
import { useLostWorkStore } from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import type {
    DocumentRoom,
    DocumentRoomOptions,
    LostWork,
    RoomUser,
} from '@tinycld/core/client/lib/realtime/types'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { useFocusEffect } from 'one'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

const nothingToFollow = () => () => {}
const loading = () => LOADING
const nothingPending = () => false
const nothingToOpen = () => {}

/**
 * The live room of a document: `documentId` is the value of a `yjs` field, and null opens nothing. All parts of the app
 * that ask for one id get one room. While one of them is on the page in front, the others see the user. An edit that the
 * server does not have yet keeps the room open after the last part left. It works only below `DataProvider`.
 *
 *     const room = useDocumentRoom(page.body, { title: page.title, getCopy })
 *     const { doc, awareness, user, canEdit } = room
 */
export function useDocumentRoom(
    documentId: string | null,
    options: DocumentRoomOptions = {}
): DocumentRoom {
    const db = useDb()
    if (db === null) throw new Error('useDocumentRoom needs a DataProvider above it')
    const user = useRoomUser(db)
    const [front] = useState(createFront)
    const [held, setHeld] = useState<ReturnType<typeof holdRoom> | null>(null)

    // Not a state: a page behind another one can be frozen, so it renders nothing when it loses the focus.
    // `useFocusEffect` of `one` keeps the first callback.
    useFocusEffect(() => {
        front.setFocused(true)
        return () => front.setFocused(false)
    }, [])
    useEffect(() => front.setUser(user), [front, user])
    useEffect(() => {
        if (documentId === null) return
        const next = holdRoom(db.connection, documentId)
        setHeld(next)
        front.sit(next.seat)
        return () => {
            front.sit(null)
            next.seat.leave()
        }
    }, [db, documentId, front])
    // Each render: the title and the content of the copy can change
    useEffect(() => front.describe(options))

    // Never the room of another id or `Db`, also not in the render before the effect. A room that is open already shows
    // in the first render of a new part.
    const isHeld =
        held !== null &&
        !held.seat.isLeft &&
        held.room.connection === db.connection &&
        held.room.documentId === documentId
    let room = isHeld ? held.room : undefined
    if (room === undefined && documentId !== null) room = findRoom(db.connection, documentId)

    const state = useSyncExternalStore(
        room?.subscribe ?? nothingToFollow,
        room?.getState ?? loading,
        room?.getState ?? loading
    )
    return {
        ...state,
        user,
        lostWork: useLostWork(db, documentId, room?.id),
        hasPendingEdits: room?.hasPendingEdits ?? nothingPending,
        openAgain: room?.openAgain ?? nothingToOpen,
    }
}

/** The changes of this room that the server does not take, else those of an earlier room of the document. */
function useLostWork(
    { connection }: Db,
    documentId: string | null,
    roomId: number | undefined
): LostWork | null {
    const entry = useLostWorkStore(({ entries }) => {
        const found = entries.filter(
            one => one.connection === connection && one.documentId === documentId
        )
        return found.find(one => one.id === roomId) ?? found[0]
    })
    return useMemo(
        () => (entry === undefined ? null : { ...entry, isOfThisRoom: entry.id === roomId }),
        [entry, roomId]
    )
}

/** The signed-in user as the others see them, from their live row, so that a new name shows. */
function useRoomUser({ userId, auth }: Db): RoomUser | undefined {
    const { record } = useRecord(useUsers(), userId)
    // Until the row loads. During an impersonation the session has another user
    const own = auth.user?.id === userId ? auth.user.name : undefined
    const name = record?.name ?? own
    return useMemo(
        () => (name === undefined ? undefined : { id: userId, name, color: colorForUser(userId) }),
        [userId, name]
    )
}

/** Tells the seat of a part who to show: the user while the page of the part has the focus. */
function createFront() {
    let seat: Seat | null = null
    let user: RoomUser | undefined
    let isFocused = false
    const tell = () => seat?.show(isFocused ? (user ?? null) : null, isFocused)
    return {
        sit(next: Seat | null) {
            seat = next
            tell()
        },
        setUser(next: RoomUser | undefined) {
            user = next
            tell()
        },
        setFocused(next: boolean) {
            isFocused = next
            tell()
        },
        describe(options: DocumentRoomOptions) {
            seat?.describe(options)
        },
    }
}
