import type * as ferrobase from 'ferrobase:server'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { EMBED_LIMITS, embedImages } from '@tinycld/core/server/file-viewer/embed-images'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'

// `files` works only in a server. The routes are in the server code of core of a copy of the app: see session.test.ts

const ROUTES = `
import { files, routes } from 'ferrobase:server'
import { embedImages } from './file-viewer/embed-images'

routes.post('/probe/files', async request => {
    const claim = new URL(request.url).searchParams.get('claim') ?? undefined
    return Response.json(await files.put(request.body ?? '', { name: 'a.bin', type: claim }))
}, { public: true, stream: true })

// Many files in one request, 8 at one time, which is the most that a call can have open. On a busy machine 100 requests
// take 10 s, and 100 files one after the other up to 8 s. With \`stream\` the call has 10 minutes and not 10 seconds.
routes.post('/probe/copies', async request => {
    const { searchParams } = new URL(request.url)
    const count = Number(searchParams.get('count'))
    const file = { name: 'a.bin', type: searchParams.get('claim') ?? undefined }
    const bytes = await request.arrayBuffer()
    const stored: { id: string }[] = []
    while (stored.length < count) {
        // Each one holds a copy of the bytes, and a call has 16 MiB with the code of core
        const length = Math.min(4, count - stored.length)
        stored.push(...(await Promise.all(Array.from({ length }, () => files.put(bytes, file)))))
    }
    return Response.json(stored.map(({ id }) => id))
}, { public: true, stream: true })

// The real store, which also tells what was read. \`size\` is a wrong size for each file.
function watched(size: number | undefined) {
    const asked: string[] = []
    const read = { asked, bytes: 0 }
    const get = async (id: string) => {
        asked.push(id)
        const { file, body } = await files.get(id)
        const reader = body.getReader()
        const counted = new ReadableStream<Uint8Array>({
            async pull(controller) {
                const { done, value } = await reader.read()
                if (done) return controller.close()
                read.bytes += value.length
                controller.enqueue(value)
            },
            cancel: () => reader.cancel(),
        }, { highWaterMark: 0 })
        return { file: size === undefined ? file : { ...file, size }, body: counted }
    }
    return { files: { get }, read }
}

routes.post('/probe/embed', async request => {
    const { ids, options, size } = await request.json()
    const { files, read } = watched(size)
    const images = await embedImages({ files }, ids, options)
    return Response.json({ images: [...images], read })
}, { public: true })

// The simple way of a route: one text. The euro sign makes each character of that text two bytes.
routes.post('/probe/document', async request => {
    const { ids, htmlBytes } = await request.json()
    const images = await embedImages({ files }, ids)
    let html = '<p>\\u20ac</p>' + 'a'.repeat(htmlBytes)
    for (const image of images.values()) {
        html += 'data' in image ? '<img src="' + image.data + '">' : '<p>' + image.reason + '</p>'
    }
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}, { public: true })
`

const KIB = 1024
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const latin = (text: string) => [...text].map(character => character.charCodeAt(0))

let app: ScratchApp
let server: TestServer
let directory: string

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-embed-images-'))
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/embed-probe.ts'), ROUTES)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './embed-probe'\n")
    server = await startWithLog(directory, binary =>
        startServer({ app: app.dir, env: 'test', binary })
    )
})

afterAll(async () => {
    try {
        await server?.stop()
    } finally {
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    }
})

/** The bytes of a file that begins with `start`. The other bytes differ, so a wrong order shows. */
function bytesOf(size: number, start = PNG) {
    const bytes = Uint8Array.from({ length: size }, (_, at) => (at * 31 + (at >> 8)) % 256)
    bytes.set(start.slice(0, size))
    return bytes
}

const post = (path: string, body: BodyInit) =>
    fetch(`${server.url}/api/core/probe/${path}`, { method: 'POST', body })

async function store(bytes: Uint8Array<ArrayBuffer>, claim = 'image/png'): Promise<string> {
    const response = await post(`files?claim=${encodeURIComponent(claim)}`, bytes)
    expect(response.status, await response.clone().text()).toBe(200)
    return (await response.json()).id
}

/** Stores `count` files with the same bytes, and gives their ids. */
const storeCopies = (
    count: number,
    bytes: Uint8Array<ArrayBuffer>,
    claim = 'image/png'
): Promise<string[]> =>
    withLog(server, async () => {
        const query = new URLSearchParams({ count: String(count), claim })
        const response = await post(`copies?${query}`, bytes)
        expect(response.status).toBe(200)
        const ids: string[] = await response.json()
        expect(new Set(ids).size).toBe(count)
        return ids
    })

interface Given {
    images: Awaited<ReturnType<typeof embedImages>>
    read: { asked: string[]; bytes: number }
}

interface Asked {
    options?: Parameters<typeof embedImages>[2]
    size?: number
}

const embed = (ids: string[], asked: Asked = {}): Promise<Given> =>
    withLog(server, async () => {
        const response = await post('embed', JSON.stringify({ ids, ...asked }))
        expect(response.status).toBe(200)
        const { images, read } = await response.json()
        return { images: new Map(images), read }
    })

const dataOf = (type: string, bytes: Uint8Array) => ({
    data: `data:${type};base64,${Buffer.from(bytes).toString('base64')}`,
})

test('the types fit the server', () => {
    expectTypeOf<Pick<typeof ferrobase, 'files'>>().toExtend<Parameters<typeof embedImages>[0]>()
})

test.each([
    ['image/png', PNG],
    ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0]],
    ['image/gif', latin('GIF89a')],
    ['image/webp', latin('RIFF\x01\x02\x03\x04WEBP')],
    ['image/avif', [0, 0, 0, 28, ...latin('ftypavif')]],
])('gives the bytes of %s', async (type, start) => {
    const bytes = bytesOf(1000, start)
    const id = await store(bytes, type)
    expect((await embed([id])).images).toEqual(new Map([[id, dataOf(type, bytes)]]))
})

// The server gives 64 KiB at a time, and base64 has groups of three bytes
test.each([65_535, 65_536, 65_537, 200_000])('gives an image of %i bytes in full', async size => {
    const bytes = bytesOf(size)
    const id = await store(bytes)
    const { images } = await embed([id])
    expect(images.get(id)).toEqual(dataOf('image/png', bytes))
})

describe('the reasons', () => {
    test('a file that is not there is missing, and the others still come', async () => {
        const id = await store(bytesOf(100))
        const gone = newId()
        const { images } = await embed([gone, id])
        expect([...images]).toEqual([
            [gone, { reason: 'missing' }],
            [id, dataOf('image/png', bytesOf(100))],
        ])
    })

    test.each([
        ['an SVG', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'],
        ['a text', 'text/plain', 'a text'],
        ['a text that claims to be an image', 'image/png', 'a text'],
        [
            'an SVG that claims to be an image',
            'image/png',
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        ],
        ['an empty file', 'image/png', ''],
    ])('%s is not an image', async (_, claim, text) => {
        const id = await store(new TextEncoder().encode(text), claim)
        expect((await embed([id])).images.get(id)).toEqual({ reason: 'not_an_image' })
    })

    test('an image over the limit is too large, and nobody reads it', async () => {
        const ids = [await store(bytesOf(1000)), await store(bytesOf(1001))]
        const { images, read } = await embed(ids, { options: { maxImageBytes: 1000 } })
        expect(images.get(ids[0])).toHaveProperty('data')
        expect(images.get(ids[1])).toEqual({ reason: 'too_large' })
        expect(read.bytes).toBe(1000)
    })

    test('an image that is larger than all images may be is too large', async () => {
        const id = await store(bytesOf(1001))
        const { images } = await embed([id], { options: { maxTotalBytes: 1000 } })
        expect(images.get(id)).toEqual({ reason: 'too_large' })
    })

    test('an image that does not fit beside the others is over the total', async () => {
        const [first, second, small] = [
            await store(bytesOf(600)),
            await store(bytesOf(401)),
            await store(bytesOf(400)),
        ]
        const options = { maxTotalBytes: 1000 }
        const { images, read } = await embed([first, second, small], { options })
        expect(images.get(second)).toEqual({ reason: 'over_total' })
        // A later one can still fit
        expect(images.get(small)).toHaveProperty('data')
        expect(read.bytes).toBe(1000)
    })

    test('an id after the largest number is over the total, and nobody asks for its file', async () => {
        const ids = [await store(bytesOf(10)), newId(), await store(bytesOf(10))]
        const { images, read } = await embed(ids, { options: { maxImages: 2 } })
        expect(images.get(ids[1])).toEqual({ reason: 'missing' })
        expect(images.get(ids[2])).toEqual({ reason: 'over_total' })
        expect(read.asked).toEqual(ids.slice(0, 2))
    })
})

describe('a file that says a wrong size', () => {
    test('the read stops soon after the limit of one image', async () => {
        const id = await store(bytesOf(1000 * KIB))
        const options = { maxImageBytes: 100 * KIB }
        const { images, read } = await embed([id], { options, size: 10 })
        expect(images.get(id)).toEqual({ reason: 'too_large' })
        // At most one more part of 64 KiB
        expect(read.bytes).toBeLessThanOrEqual(164 * KIB)
    })

    test('the read stops soon after the limit of all images', async () => {
        const ids = [await store(bytesOf(90 * KIB)), await store(bytesOf(1000 * KIB))]
        const options = { maxImageBytes: 2000 * KIB, maxTotalBytes: 100 * KIB }
        const { images, read } = await embed(ids, { options, size: 10 })
        expect(images.get(ids[0])).toHaveProperty('data')
        // Nobody knows how large it is, only that it does not fit
        expect(images.get(ids[1])).toEqual({ reason: 'over_total' })
        expect(read.bytes).toBeLessThanOrEqual(164 * KIB)
    })

    test('an image that is smaller than it says comes in full, and only its bytes count', async () => {
        const ids = [await store(bytesOf(100)), await store(bytesOf(101))]
        const options = { maxTotalBytes: 201 }
        const { images } = await embed(ids, { options, size: 101 })
        expect(images.get(ids[0])).toEqual(dataOf('image/png', bytesOf(100)))
        expect(images.get(ids[1])).toEqual(dataOf('image/png', bytesOf(101)))
    })
})

// The server lets a call have 8 bodies open at one time. A small file does not show the fault: the server reads it in full
// before the answer, and then it is not open.
describe('a call with many large files that give no image closes each of them', () => {
    const options = { maxImageBytes: 99 }
    test.each([
        ['no image', 'text/plain', {}, 'not_an_image'],
        ['a large size', 'image/png', { options }, 'too_large'],
        ['a wrong size', 'image/png', { options, size: 10 }, 'too_large'],
    ])('%s', async (_, claim, asked, reason) => {
        const bytes = bytesOf(1000 * KIB, claim === 'image/png' ? PNG : latin('a text'))
        const ids = await storeCopies(20, bytes, claim)
        const { images } = await embed(ids, asked)
        expect([...images]).toEqual(ids.map(id => [id, { reason }]))
    })
})

describe.each(['maxImageBytes', 'maxTotalBytes', 'maxImages'])('a wrong %s', name => {
    test.each([
        Number.NaN,
        -1,
        1.5,
        Number.POSITIVE_INFINITY,
    ])('%s throws, and no file is asked for', async limit => {
        const get = () => Promise.reject(new Error('asked'))
        await expect(embedImages({ files: { get } }, [newId()], { [name]: limit })).rejects.toThrow(
            `${name} must be a whole number of 0 or more`
        )
    })
})

test('a limit of 0 lets no image through', async () => {
    const id = await store(bytesOf(100))
    const none = { asked: [], bytes: 0 }
    expect(await embed([id], { options: { maxImages: 0 } })).toEqual({
        images: new Map([[id, { reason: 'over_total' }]]),
        read: none,
    })
    const { images } = await embed([id], { options: { maxTotalBytes: 0 } })
    expect(images.get(id)).toEqual({ reason: 'too_large' })
})

test('an id with a wrong form fails the call, and is not missing', async () => {
    const response = await post('embed', JSON.stringify({ ids: ['../a'] }))
    expect(response.status).toBe(500)
    await response.text()
})

test('the same id two times is read one time and counts one time', async () => {
    const id = await store(bytesOf(600))
    const { images, read } = await embed([id, id], {
        options: { maxTotalBytes: 1000, maxImages: 1 },
    })
    expect([...images]).toEqual([[id, dataOf('image/png', bytesOf(600))]])
    expect(read).toEqual({ asked: [id], bytes: 600 })
})

test('reads no id that the route did not give, also when an image names one', async () => {
    const other = await store(bytesOf(50))
    const id = await store(bytesOf(500, [...PNG, ...latin(`/api/files/${other}`)]))
    const { read } = await embed([id])
    expect(read.asked).toEqual([id])
})

describe('a call of 16 MiB with the default limits', () => {
    const documentOf = (ids: string[], htmlBytes: number) =>
        withLog(server, async () => {
            const response = await post('document', JSON.stringify({ ids, htmlBytes }))
            expect(response.status).toBe(200)
            return response.text()
        })
    const imagesIn = (html: string) => html.split('<img ').length - 1

    test('holds one image of the largest size, with much HTML', async () => {
        const id = await store(bytesOf(EMBED_LIMITS.maxImageBytes))
        const html = await documentOf([id], 256 * KIB)
        expect(imagesIn(html)).toBe(1)
        expect(html.endsWith('">')).toBe(true)
    })

    test('holds the largest number of images with the largest total', async () => {
        const { maxImages, maxTotalBytes } = EMBED_LIMITS
        const ids = await storeCopies(maxImages, bytesOf(Math.floor(maxTotalBytes / maxImages)))
        expect(imagesIn(await documentOf(ids, 256 * KIB))).toBe(maxImages)
    })

    test('refuses images of many times its memory', async () => {
        const id = await store(bytesOf(20 * KIB * KIB))
        expect(await documentOf([id], 0)).toContain('too_large')
    })
})
