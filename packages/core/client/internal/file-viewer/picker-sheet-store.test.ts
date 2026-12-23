import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import {
    dismissPickerSheet,
    pickFromSheet,
    untilUserChange,
    usePickerSheetStore,
} from '@tinycld/core/client/internal/file-viewer/picker-sheet-store'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'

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

beforeEach(() => dismissPickerSheet())

const photo: PickedFile = {
    name: 'a.jpg',
    type: 'image/jpeg',
    size: 1,
    file: new File(['a'], 'a.jpg', { type: 'image/jpeg' }),
}

const request = () => usePickerSheetStore.getState().request

/** The picker of a source, which ends when the test says so. */
function heldPicker() {
    const sources: string[] = []
    let end = (_files: PickedFile[]) => {}
    const launch = (source: string) => {
        sources.push(source)
        return new Promise<PickedFile[]>(resolve => {
            end = resolve
        })
    }
    return { launch, sources, end: (files: PickedFile[]) => end(files) }
}

test('a dismissal before the choice gives no files', async () => {
    const picking = pickFromSheet(['camera', 'documents'], heldPicker().launch)
    dismissPickerSheet()
    expect(await picking).toEqual([])
    expect(request()).toBeNull()
})

test('a second request ends the first with no files', async () => {
    const first = pickFromSheet(['camera', 'documents'], heldPicker().launch)
    pickFromSheet(['documents', 'photoLibrary'], heldPicker().launch)
    expect(await first).toEqual([])
    expect(request()?.sources).toEqual(['documents', 'photoLibrary'])
})

test('the choice gives the files of the picker, and then the sheet closes', async () => {
    const picker = heldPicker()
    const picking = pickFromSheet(['camera', 'documents'], picker.launch)
    request()?.choose('camera')
    expect(request()).not.toBeNull()
    picker.end([photo])
    expect(await picking).toEqual([photo])
    expect(request()).toBeNull()
})

test('a second press of a row opens no second picker', () => {
    const picker = heldPicker()
    pickFromSheet(['camera', 'documents'], picker.launch)
    request()?.choose('camera')
    request()?.choose('documents')
    expect(picker.sources).toEqual(['camera'])
})

test('a close after the choice keeps the files', async () => {
    const picker = heldPicker()
    const picking = pickFromSheet(['camera', 'documents'], picker.launch)
    request()?.choose('documents')
    dismissPickerSheet()
    expect(request()).toBeNull()
    picker.end([photo])
    expect(await picking).toEqual([photo])
})

test('the end of an old picker does not close a new sheet', async () => {
    const picker = heldPicker()
    const first = pickFromSheet(['camera', 'documents'], picker.launch)
    request()?.choose('camera')
    pickFromSheet(['camera', 'documents'], heldPicker().launch)
    const second = request()
    picker.end([photo])
    expect(await first).toEqual([photo])
    expect(request()).toBe(second)
})

test('a picker that fails rejects, and the sheet closes', async () => {
    const picking = pickFromSheet(['camera', 'documents'], async () => {
        throw new Error('no camera')
    })
    request()?.choose('camera')
    await expect(picking).rejects.toThrow('no camera')
    expect(request()).toBeNull()
})

test('a change of the user ends a request with no files', async () => {
    await currentSession()?.signIn(OWNER, PASSWORD)
    const chosen = heldPicker()
    const launched = untilUserChange(pickFromSheet(['camera', 'documents'], chosen.launch))
    request()?.choose('camera')
    const waiting = untilUserChange(pickFromSheet(['camera', 'documents'], heldPicker().launch))
    await currentSession()?.signIn(MEMBER, PASSWORD)
    expect(await waiting).toEqual([])
    expect(await launched).toEqual([])
    expect(request()).toBeNull()
})
