// Not in `upload-store.test.ts`: that one has a page, and a page talks only to the server that it came from
import { type UploadingFile, useUploadStore } from '@tinycld/core/client/file-viewer/upload-store'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

afterEach(() => vi.unstubAllGlobals())

/** A request that gets no answer. */
class HeldRequest extends EventTarget {
    static sent: HeldRequest[] = []
    readonly upload = new EventTarget()
    isCut = false
    open() {}
    setRequestHeader() {}
    send() {
        HeldRequest.sent.push(this)
    }
    abort() {
        this.isCut = true
        this.dispatchEvent(new Event('abort'))
        this.dispatchEvent(new Event('loadend'))
    }
}

const { add, update } = useUploadStore.getState()
const rows = () => useUploadStore.getState().uploadingFiles

const rowOf = (name: string): UploadingFile => ({
    id: name,
    name,
    scopeId: 'widget1',
    size: 3,
    loaded: 0,
    status: 'pending',
})

/** Uploads in the way of a feature: a row for each file, then one file after the other. Gives the failures. */
async function uploadAll(names: string[]) {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    const { uploadFile } = filesOf(db)
    const failures: unknown[] = []
    add(names.map(rowOf))
    for (const name of names) {
        update(name, { status: 'uploading' })
        try {
            await uploadFile(new File(['abc'], name), {
                onProgress: loaded => update(name, { loaded }),
            })
            update(name, { status: 'done' })
        } catch (error) {
            failures.push(error)
            update(name, { status: 'error', errorMessage: String(error) })
        }
    }
    return failures
}

test('a change of the user stops the uploads that run and wait, and none comes into the new list', async () => {
    vi.stubGlobal('XMLHttpRequest', HeldRequest)
    await currentSession()?.signIn(OWNER, PASSWORD)
    const uploads = uploadAll(['one.txt', 'two.txt'])
    await untilPasses(() => expect(HeldRequest.sent).toHaveLength(1))
    expect(rows()).toMatchObject([{ status: 'uploading' }, { status: 'pending' }])

    await currentSession()?.signIn(MEMBER, PASSWORD)
    expect(HeldRequest.sent[0].isCut).toBe(true)
    expect(rows()).toEqual([])

    add([rowOf('of the member')])
    expect(await uploads).toMatchObject([{ code: 'other_user' }, { code: 'other_user' }])
    expect(HeldRequest.sent).toHaveLength(1)
    expect(rows()).toEqual([rowOf('of the member')])
})
