import { watchedBody } from '@tinycld/core/server/internal/forms/web/upload-body'
import { describe, expect, test } from 'vitest'

/** A body that gives one part of each size. */
function partsOf(...sizes: number[]) {
    const left = [...sizes]
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            const size = left.shift()
            if (size === undefined) return controller.close()
            controller.enqueue(new Uint8Array(size))
        },
    })
}

async function read(body: ReadableStream<Uint8Array>, limit: number) {
    let parts = 0
    const { stream, isOverLimit } = watchedBody(body, limit, async () => {
        parts++
    })
    let bytes = 0
    const reader = stream.getReader()
    const run = async () => {
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
            bytes += next.value.byteLength
        }
    }
    // The fault of a body that fails is what the test reads
    await run().catch(() => {})
    return { bytes, parts, isOverLimit: isOverLimit() }
}

describe('a watched body', () => {
    test('gives all bytes up to the limit', async () => {
        expect(await read(partsOf(4, 6), 10)).toMatchObject({ bytes: 10, isOverLimit: false })
    })

    test('tells of each part that arrives', async () => {
        expect(await read(partsOf(1, 2, 3), 10)).toMatchObject({ bytes: 6, parts: 3 })
    })

    test('fails at the first byte over the limit', async () => {
        expect(await read(partsOf(5, 6, 1), 10)).toMatchObject({ bytes: 5, isOverLimit: true })
    })
})
