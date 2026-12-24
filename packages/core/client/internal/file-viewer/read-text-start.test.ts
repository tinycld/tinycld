import {
    readTextStart,
    TEXT_BYTES,
} from '@tinycld/core/client/internal/file-viewer/read-text-start'
import { expect, it, vi } from 'vitest'

const bytesOf = (text: string) => new TextEncoder().encode(text)

/** A server that knows ranges. */
const withRanges =
    (file: Uint8Array<ArrayBuffer>) => async (init: { headers: Record<string, string> }) => {
        const [start, end] = init.headers.Range.slice('bytes='.length).split('-').map(Number)
        if (file.length === 0) {
            return new Response('{}', { status: 416, headers: { 'Content-Range': 'bytes */0' } })
        }
        const part = file.slice(start, end + 1)
        const range = `bytes ${start}-${start + part.length - 1}/${file.length}`
        return new Response(part, { status: 206, headers: { 'Content-Range': range } })
    }

it('gives a small file as it is, also an empty one', async () => {
    const text = 'a line\nand “another” 🦖'
    expect(await readTextStart(withRanges(bytesOf(text)))).toEqual({ text, isCut: false })
    expect(await readTextStart(withRanges(bytesOf('')))).toEqual({ text: '', isCut: false })
    const full = bytesOf('a'.repeat(TEXT_BYTES))
    expect(await readTextStart(withRanges(full))).toMatchObject({ isCut: false })
})

it.each([
    ['2 bytes', 'é'],
    ['3 bytes', '€'],
    ['4 bytes', '🦖'],
])('shows no broken character when the cut is in one of %s', async (_, character) => {
    const size = bytesOf(character).length
    for (let before = 1; before <= size; before += 1) {
        const start = 'a'.repeat(TEXT_BYTES - before)
        const read = await readTextStart(withRanges(bytesOf(`${start}${character}end`)))
        expect(read?.isCut).toBe(true)
        expect(read?.text).toBe(before === size ? start + character : start)
    }
})

it('stops the answer of a server that sends the full file', async () => {
    let sent = 0
    let isStopped = false
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            sent += 1
            controller.enqueue(bytesOf('b'.repeat(40_000)))
        },
        cancel() {
            isStopped = true
        },
    })
    // Also a very large one: it can stop
    const read = await readTextStart(async () => new Response(body), 50_000_000)
    expect(read).toEqual({ text: 'b'.repeat(TEXT_BYTES), isCut: true })
    expect(isStopped).toBe(true)
    expect(sent).toBeLessThan(6)
})

it('counts a full range as cut when the server does not tell the size', async () => {
    const answer = (length: number) => async () => {
        const headers = { 'Content-Range': `bytes 0-${length - 1}/*` }
        return new Response('c'.repeat(length), { status: 206, headers })
    }
    expect(await readTextStart(answer(TEXT_BYTES))).toMatchObject({ isCut: true })
    expect(await readTextStart(answer(TEXT_BYTES - 1))).toMatchObject({ isCut: false })
})

it('does not read a very large file that it cannot stop', async () => {
    const readAll = vi.fn(async () => bytesOf('d'.repeat(TEXT_BYTES + 5)).buffer)
    // As on native: the answer has no stream
    const answer = (status: number, headers = {}) => {
        const response = new Response(null, { status, headers })
        response.arrayBuffer = readAll
        return async () => response
    }
    const large = 50_000_000
    expect(await readTextStart(answer(200), large)).toBeNull()
    expect(await readTextStart(answer(200, { 'Content-Length': `${large}` }))).toBeNull()
    expect(readAll).not.toHaveBeenCalled()

    // One range of a large file is small
    const range = { 'Content-Range': `bytes 0-${TEXT_BYTES - 1}/${large}` }
    expect(await readTextStart(answer(206, range), large)).toMatchObject({ isCut: true })
    expect(await readTextStart(answer(200), 200_000)).toMatchObject({ isCut: true })
})

it('rejects a refusal, so that the viewer asks for a new address', async () => {
    const refuse = async () => new Response('{}', { status: 403 })
    await expect(readTextStart(refuse)).rejects.toThrow('403')
})
