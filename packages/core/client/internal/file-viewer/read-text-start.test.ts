import {
    readTextStart,
    TEXT_BYTES,
} from '@tinycld/core/client/internal/file-viewer/read-text-start'
import { expect, it } from 'vitest'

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
        const { text, isCut } = await readTextStart(withRanges(bytesOf(`${start}${character}end`)))
        expect(isCut).toBe(true)
        expect(text).toBe(before === size ? start + character : start)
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
    const { text, isCut } = await readTextStart(async () => new Response(body))
    expect(text).toBe('b'.repeat(TEXT_BYTES))
    expect(isCut).toBe(true)
    expect(isStopped).toBe(true)
    expect(sent).toBeLessThan(6)
})

it('rejects a refusal, so that the viewer asks for a new address', async () => {
    const refuse = async () => new Response('{}', { status: 403 })
    await expect(readTextStart(refuse)).rejects.toThrow('403')
})
