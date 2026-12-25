// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import {
    type PickFilesOptions,
    usePickFiles,
} from '@tinycld/core/client/file-viewer/use-pick-files'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { DetachedWindowAPI } from 'happy-dom'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    // As a page of the app does
    startSession()
    server = await startCoreServer()
    // On web the server is the origin of the page
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.setURL(server.url)
    setActiveServer(server.url)
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

const openedInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')

afterEach(() => openedInput()?.remove())

function pick(options?: PickFilesOptions) {
    const { result } = renderHook(() => usePickFiles())
    const picking = result.current.pickFiles(options)
    const input = openedInput()
    if (input === null) throw new Error('No file input opened')
    return { picking, input }
}

test('a change gives the files, and the input leaves the document', async () => {
    const { picking, input } = pick()
    const file = new File(['abc'], 'a.txt', { type: 'text/plain' })
    Object.defineProperty(input, 'files', { value: [file] })
    input.dispatchEvent(new Event('change'))
    expect(await picking).toEqual([{ name: 'a.txt', type: 'text/plain', size: 3, file }])
    expect(openedInput()).toBeNull()
})

test('a cancel gives no files, and the input leaves the document', async () => {
    const { picking, input } = pick()
    input.dispatchEvent(new Event('cancel'))
    expect(await picking).toEqual([])
    expect(openedInput()).toBeNull()
})

test('a change of the user ends the request with no files, and the input leaves the document', async () => {
    await currentSession()?.signIn(OWNER, PASSWORD)
    const { picking } = pick()
    await currentSession()?.signIn(MEMBER, PASSWORD)
    expect(await picking).toEqual([])
    expect(openedInput()).toBeNull()
})

test('the input takes many files of each type by default', () => {
    const { input } = pick({ sources: ['camera'] })
    expect(input.multiple).toBe(true)
    expect(input.accept).toBe('')
})

test('the input has the limits of the caller', () => {
    const { input } = pick({ multiple: false, mimeTypes: ['image/*', 'application/pdf'] })
    expect(input.multiple).toBe(false)
    expect(input.accept).toBe('image/*,application/pdf')
})
