// @vitest-environment happy-dom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { usePhotoPick } from '@tinycld/core/client/internal/components/settings/picture/use-photo-pick'
import { useAvatarMutations } from '@tinycld/core/client/internal/components/settings/profile/use-avatar-editor'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import type { PreparedAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { currentDb, type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { DEFAULT_CROP, serializeCrop } from '@tinycld/core/shared/lib/avatar'
import type { DetachedWindowAPI } from 'happy-dom'
import { createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

// The orders of events that a browser test cannot make: a change of the user, a late photo, a row that leaves the store.

const page = vi.hoisted(() => ({ pathname: '' }))
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useReadCommittedUrl: () => () => ({ ...page, params: {}, href: page.pathname }),
}))

let server: TestServer
let db: Db
let otherId: string
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    // As a page of the app does
    startSession()
    server = await startCoreServer()
    // The app on web talks to the server of its page
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.setURL(server.url)
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    otherId = (await server.signIn({ role: 'member' })).id
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
    page.pathname = '/a/settings/profile'
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    db.close()
    stopNotices()
    useConnectivityStore.setState({ isOnline: true })
    vi.unstubAllGlobals()
})

const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(DbProvider, { db }, children)

/** The smallest PNG: the server reads the first bytes of an image. */
const PNG = Uint8Array.from(
    atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    ),
    char => char.charCodeAt(0)
)

const photoOf = () => {
    const { promise: released, resolve } = Promise.withResolvers<void>()
    const release = vi.fn(resolve)
    const photo: PreparedAvatarImage = {
        uri: 'blob:photo',
        type: 'image/png',
        asFile: name => new File([PNG], name, { type: 'image/png' }),
        release,
    }
    return { photo, release, released }
}

/** Holds each upload until `go`. */
function holdUploads() {
    const gate = Promise.withResolvers<void>()
    const sent: string[] = []
    const Real = XMLHttpRequest
    vi.stubGlobal(
        'XMLHttpRequest',
        class extends Real {
            override send(body?: XMLHttpRequestBodyInit) {
                sent.push('upload')
                gate.promise.then(() => super.send(body))
            }
        }
    )
    return { sent, go: gate.resolve }
}

test('two uploads end when their screen is gone, and the row of the user with it', async () => {
    const uploads = holdUploads()
    // An upload needs the session of the app, and not only a token
    db.close()
    setActiveServer(server.url)
    await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
    const ofSession = currentDb()
    if (ofSession === null) throw new Error('nobody is signed in')
    db = ofSession
    const { userId } = db

    const screen = renderHook(
        () => {
            const users = useUsers()
            return {
                users,
                own: useRecord(users, userId),
                other: useRecord(users, otherId),
                upload: useAvatarMutations(userId).upload,
            }
        },
        { wrapper }
    )
    await waitFor(() => {
        expect(screen.result.current.own.record).toBeDefined()
        expect(screen.result.current.other.record).toBeDefined()
    })
    const { users, own, upload } = screen.result.current
    const avatarBefore = own.record?.avatar
    const first = photoOf()
    const second = photoOf()
    act(() => {
        upload({ photo: first.photo, crop: DEFAULT_CROP })
        upload({ photo: second.photo, crop: { x: 0, y: 0, zoom: 2, aspect: 1.5 } })
    })
    await waitFor(() => expect(uploads.sent).toHaveLength(1))

    screen.unmount()
    // A row that nothing holds leaves the store
    await waitFor(() => expect(users.has(otherId)).toBe(false))
    uploads.go()
    await second.released
    expect(first.release).toHaveBeenCalledOnce()
    expect(notices).toEqual([])

    const { result } = renderHook(() => useRecord(useUsers(), userId), { wrapper })
    const crop = { x: 0, y: 0, zoom: 2, aspect: 1.5 }
    await waitFor(() => expect(result.current.record?.avatar_crop).toBe(serializeCrop(crop)))
    expect(result.current.record?.avatar).not.toBe(avatarBefore)
})

const renderPick = () => {
    const onPhoto = vi.fn<(photo: PreparedAvatarImage) => void>()
    const { result } = renderHook(() => usePhotoPick('settings.avatar.pick', onPhoto), { wrapper })
    /** Starts a pick whose file is chosen, and gives what ends its reading. */
    const start = () => {
        const reading = Promise.withResolvers<PreparedAvatarImage | null>()
        act(() =>
            result.current.start(onPicked => {
                onPicked()
                return reading.promise
            })
        )
        return reading
    }
    return { result, onPhoto, start }
}

test('a photo is released when the user changes while the app reads it', async () => {
    const { onPhoto, start } = renderPick()
    const { photo, release } = photoOf()
    const reading = start()
    db.close()
    reading.resolve(photo)
    await waitFor(() => expect(release).toHaveBeenCalledOnce())
    expect(onPhoto).not.toHaveBeenCalled()
    expect(notices).toEqual([])
})

// On native the page stays mounted below the next one, and its dialog would open above that page
test('a photo is released when the user went to another page while the app reads it', async () => {
    const { onPhoto, start } = renderPick()
    const { photo, release } = photoOf()
    const reading = start()
    page.pathname = '/a/settings/labels'
    reading.resolve(photo)
    await waitFor(() => expect(release).toHaveBeenCalledOnce())
    expect(onPhoto).not.toHaveBeenCalled()
    expect(notices).toEqual([])
})

test('an older photo does not take the place of a newer one', async () => {
    const { result, onPhoto, start } = renderPick()
    const older = photoOf()
    const newer = photoOf()
    const readingOlder = start()
    const readingNewer = start()
    readingNewer.resolve(newer.photo)
    await waitFor(() => expect(onPhoto).toHaveBeenCalledWith(newer.photo))
    readingOlder.resolve(older.photo)
    await waitFor(() => expect(older.release).toHaveBeenCalledOnce())
    expect(onPhoto).toHaveBeenCalledOnce()
    expect(newer.release).not.toHaveBeenCalled()
    expect(result.current.isReading).toBe(false)
})

test('with no connection, a file that is no picture still gives its own text', async () => {
    const { result, start } = renderPick()
    const reading = start()
    expect(result.current.isReading).toBe(true)
    useConnectivityStore.setState({ isOnline: false })
    reading.reject(new UserError('We could not read this picture.'))
    await waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].body).toBe('We could not read this picture.')
    await waitFor(() => expect(result.current.isReading).toBe(false))
})
