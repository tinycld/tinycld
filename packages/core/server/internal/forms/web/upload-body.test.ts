import { longestWait, watchedBody } from '@tinycld/core/server/internal/forms/web/upload-body'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// When an upload is too slow: 20 s of silence, or an average under 16 KB each second of waits after 30 s of them.
const KB = 1024
const LIMIT = 100 * 1024 * KB

describe('the longest wait for the next part', () => {
    test('is 20 s', () => {
        expect(longestWait(0, 0)).toBe(20_000)
        expect(longestWait(5_000, KB)).toBe(20_000)
    })

    test('ends with the 30 s that have no least average', () => {
        expect(longestWait(15_000, 0)).toBe(15_000)
        expect(longestWait(29_000, KB)).toBe(1_000)
    })

    test('later keeps the average at 16 KB each second', () => {
        // 1 MB is 64 s at 16 KB each second
        expect(longestWait(50_000, 1024 * KB)).toBe(14_000)
        // Far above the average, so only the silence can end it
        expect(longestWait(40_000, 10 * 1024 * KB)).toBe(20_000)
        // Already under the average
        expect(longestWait(70_000, 1024 * KB)).toBe(0)
    })
})

/** A client that sends one byte `gap` ms after the server asks for it, `count` times. A gap of null is silence. */
function client(gap: number | null, count: number) {
    let left = count
    const source: UnderlyingDefaultSource<Uint8Array> = {
        async pull(controller) {
            if (left === 0) return controller.close()
            if (gap === null) return new Promise<void>(() => {})
            await new Promise(resolve => setTimeout(resolve, gap))
            left--
            controller.enqueue(new Uint8Array(1))
        },
    }
    // No part is ready before the server asks, as for a client that the server held back
    return new ReadableStream(source, { highWaterMark: 0 })
}

/** Reads the body as a server does that needs `store` ms for each part. It gives the bytes and the fault. */
async function stored(body: ReadableStream<Uint8Array>, store: number) {
    const { stream, fault } = watchedBody(body, LIMIT)
    const reader = stream.getReader()
    let bytes = 0
    const run = async () => {
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
            bytes += next.value.byteLength
            await new Promise(resolve => setTimeout(resolve, store))
        }
    }
    // The fault of a body that fails is what the test reads
    const end = run().catch(() => {})
    await vi.runAllTimersAsync()
    await end
    return { bytes, fault: fault() }
}

describe('a body', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    test('of a fast client is not cut when the server is slow to store', async () => {
        // 10 parts, and 25 s after each: more than the silence and the grace time
        expect(await stored(client(10, 10), 25_000)).toEqual({ bytes: 10, fault: null })
    })

    test('goes on after 19 s with no byte', async () => {
        expect(await stored(client(19_000, 1), 0)).toEqual({ bytes: 1, fault: null })
    })

    test('ends after 20 s with no byte', async () => {
        expect(await stored(client(null, 1), 0)).toEqual({ bytes: 0, fault: 'too_slow' })
    })

    test('ends when the waits pass 30 s with a low average', async () => {
        // A byte each 10 s: the third wait ends at the 30 s of the grace time
        const found = await stored(client(10_000, 100), 0)
        expect(found.fault).toBe('too_slow')
        expect(found.bytes).toBeLessThanOrEqual(3)
    })
})
