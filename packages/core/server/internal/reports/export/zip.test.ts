import { gzipSync } from 'node:zlib'
import { readSheet, writtenSheet } from '@tinycld/core/server/internal/reports/export/testing/cells'
import { typedRows, typedSheet } from '@tinycld/core/server/internal/reports/export/testing/sheets'
import { unzip } from '@tinycld/core/server/internal/reports/export/testing/unzip'
import { createXlsxWriter, xlsxBytes } from '@tinycld/core/server/internal/reports/export/xlsx'
import { createZip } from '@tinycld/core/server/internal/reports/export/zip'
import { expect, test, vi } from 'vitest'

/** Texts that no compressor makes much smaller, so the data comes in many chunks. */
const random = (count: number) =>
    Array.from({ length: count }, () =>
        Array.from(crypto.getRandomValues(new Uint32Array(5000)), n => n.toString(36)).join(' ')
    )

test('each file of a zip has its text, also an empty one and one of many parts', async () => {
    const parts = random(40)
    const files: [string, string[]][] = [
        ['a.xml', ['<a>🦁 עברית</a>']],
        ['empty', []],
        ['b/large.txt', parts],
        ['last', ['', 'x', '']],
    ]
    const zip = createZip()
    const bytes: Uint8Array[] = []
    for (const [name, texts] of files) {
        for await (const part of zip.file(name, texts)) bytes.push(part)
    }
    const whole = Buffer.concat([...bytes, zip.end()])
    expect([...unzip(whole)]).toEqual(files.map(([name, texts]) => [name, texts.join('')]))
    expect(whole.length).toBeLessThan(parts.join('').length)
})

/** A gzip that comes in chunks of this size. */
const gzipInChunks = (size: number) =>
    class {
        readonly readable: ReadableStream<Uint8Array>
        readonly writable: WritableStream<Uint8Array>
        constructor() {
            const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
            const parts: Uint8Array[] = []
            this.readable = readable
            const writer = writable.getWriter()
            this.writable = new WritableStream({
                write: part => {
                    parts.push(part)
                },
                close: async () => {
                    const bytes = gzipSync(Buffer.concat(parts))
                    for (let at = 0; at < bytes.length; at += size) {
                        await writer.write(bytes.subarray(at, at + size))
                    }
                    await writer.close()
                },
            })
        }
    }

test.each([1, 7, 10, 18])('a gzip in chunks of %i bytes makes the same files', async size => {
    vi.stubGlobal('CompressionStream', gzipInChunks(size))
    try {
        const files: [string, string][] = [
            ['a', '🦁 and some words'],
            ['empty', ''],
        ]
        const zip = createZip()
        const bytes: Uint8Array[] = []
        for (const [name, text] of files) {
            for await (const part of zip.file(name, [text])) bytes.push(part)
        }
        expect([...unzip(Buffer.concat([...bytes, zip.end()]))]).toEqual(files)
    } finally {
        vi.unstubAllGlobals()
    }
})

test('an error of the texts is the error of the file', async () => {
    const failing = function* () {
        yield 'a'
        throw new Error('no more rows')
    }
    const read = async () => {
        for await (const part of createZip().file('a', failing())) expect(part).toBeDefined()
    }
    await expect(read()).rejects.toThrow('no more rows')
})

// A call has one second with no wait. Long texts can become few bytes, so it is not enough that the client takes the bytes
test('each slow text of a file gets a new turn', async () => {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const slow = function* () {
        for (let i = 0; i < 20; i++) {
            now += 150
            yield 'word '.repeat(1000)
        }
    }
    try {
        for await (const part of createZip().file('a', slow())) expect(part).toBeDefined()
        expect(timers.mock.calls.length).toBeGreaterThanOrEqual(20)
    } finally {
        vi.restoreAllMocks()
    }
})

async function* textsOf(writer: ReturnType<typeof createXlsxWriter>, ended: () => void) {
    try {
        yield* writer.write(typedRows)
        yield* random(20)
        yield writer.finish([])
    } finally {
        ended()
    }
}

test('the zip of a sheet has its files, and an early end of it ends the texts', async () => {
    const writer = createXlsxWriter(typedSheet())
    const texts = async function* () {
        yield* writer.write(typedRows)
        yield writer.finish([])
    }
    const parts: Uint8Array[] = []
    for await (const part of xlsxBytes(writer.files, texts())) parts.push(part)
    const { files } = writtenSheet(createXlsxWriter(typedSheet()), [typedRows])
    expect([...readSheet(Buffer.concat(parts)).files]).toEqual([...files])

    for (const taken of [1, 25]) {
        let isEnded = false
        const other = createXlsxWriter(typedSheet())
        const file = xlsxBytes(
            other.files,
            textsOf(other, () => {
                isEnded = true
            })
        )
        for (let i = 0; i < taken; i++) await file.next()
        expect(isEnded).toBe(false)
        await file.return()
        expect(isEnded).toBe(true)
    }
})
