import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { type BrandingServer, loadBranding, readLogo } from '@tinycld/core/server/branding'
import {
    insert,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)
const TEXT = 'no picture'
const NO_LOGO = { logo: null, logoType: null }

/** A server with one file of the stored type `image/png`. Its stored `size` can differ from the size of `body`. */
function fakeServer(size: number, body: ReadableStream<Uint8Array>) {
    const warnings: string[] = []
    const ignore = () => {}
    const stored = { size, type: 'image/png', name: 'logo', createdAt: 0 }
    const server: BrandingServer = {
        db: { get: () => Promise.reject(new Error('the database is gone')) },
        files: { get: async id => ({ file: { id, ...stored }, body }) },
        log: {
            debug: ignore,
            info: ignore,
            warn: (_context, message) => warnings.push(message),
            error: (_context, message) => warnings.push(message),
        },
    }
    return { server, warnings }
}

const streamOf = (bytes: Uint8Array, onCancel?: () => void) =>
    new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(bytes)
            if (!onCancel) controller.close()
        },
        cancel: onCancel,
    })

describe('readLogo', () => {
    test('takes the type of a logo from its bytes, and a size of exactly 2 MiB', async () => {
        const { server, warnings } = fakeServer(2 * 1024 * 1024, streamOf(JPEG))
        expect(await readLogo(server, 'file')).toEqual({ logo: JPEG, logoType: 'image/jpeg' })
        expect(warnings).toEqual([])
    })

    test('gives none with no file, and asks for none', async () => {
        const { server, warnings } = fakeServer(1, streamOf(PNG))
        const files = { get: () => Promise.reject(new Error('asked')) }
        expect(await readLogo({ ...server, files }, null)).toEqual(NO_LOGO)
        expect(warnings).toEqual([])
    })

    test('gives none for a file over 2 MiB, does not read it, and writes one line', async () => {
        let isClosed = false
        const body = streamOf(PNG, () => {
            isClosed = true
        })
        const { server, warnings } = fakeServer(2 * 1024 * 1024 + 1, body)
        expect(await readLogo(server, 'file')).toEqual(NO_LOGO)
        expect(warnings).toEqual(['logo_refused'])
        expect(isClosed).toBe(true)
    })

    test('gives none and writes one line for text with the type of a picture', async () => {
        const { server, warnings } = fakeServer(TEXT.length, streamOf(Buffer.from(TEXT)))
        expect(await readLogo(server, 'file')).toEqual(NO_LOGO)
        expect(warnings).toEqual(['logo_refused'])
    })

    test('gives none and writes one line for a file that is gone, or that stops', async () => {
        const gone = fakeServer(1, streamOf(PNG))
        const files = { get: () => Promise.reject(new Error('not_found')) }
        expect(await readLogo({ ...gone.server, files }, 'file')).toEqual(NO_LOGO)
        expect(gone.warnings).toEqual(['logo_unreadable'])

        const cut = new ReadableStream<Uint8Array>({
            pull: controller => controller.error(new Error('cut')),
        })
        const stopped = fakeServer(1, cut)
        expect(await readLogo(stopped.server, 'file')).toEqual(NO_LOGO)
        expect(stopped.warnings).toEqual(['logo_unreadable'])
    })
})

test('loadBranding gives the defaults and writes one line when the row cannot be read', async () => {
    const { server, warnings } = fakeServer(1, streamOf(PNG))
    expect(await loadBranding(server)).toEqual({ name: '', ...NO_LOGO, color: '#0d9488' })
    expect(warnings).toEqual(['branding_unreadable'])
})

// The check of a write does not run for raw SQL
test.each([
    ['teal', '#0d9488'],
    ['#1E40AF', '#1e40af'],
])('loadBranding gives a correct color for the stored color %s', async (brand_color, color) => {
    const { server } = fakeServer(1, streamOf(PNG))
    const row = { id: ORG_ROW_ID, name: 'Harbor', logo: null, logo_crop: null, brand_color }
    // `get` is generic, and this one knows only one collection
    const get = async () => row as never
    expect(await loadBranding({ ...server, db: { get } })).toMatchObject({ name: 'Harbor', color })
})

const PROBE = `
import { files, log, routes } from 'ferrobase:server'
import { loadBranding } from './branding'

// JSON has no bytes
routes.get('/probe/branding', async (_request, ctx) => {
    const branding = await loadBranding({ db: ctx.db, files, log })
    return Response.json({ ...branding, logo: branding.logo && Array.from(branding.logo) })
})
`

// Only core can import the module until G25, so the route is in the server code of core of a copy of the app
describe('loadBranding in the engine of the server', () => {
    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        app = makeScratchApp({})
        addPage(app)
        writeFileSync(join(app.dir, 'packages/core/server/branding-probe.ts'), PROBE)
        const entry = join(app.dir, 'packages/core/server/index.ts')
        appendFileSync(entry, "\nimport './branding-probe'\n")
        // The one environment with the accounts and no row
        server = await startServer({ app: app.dir, env: 'test-setup', binary: app.binary })
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
        app?.remove()
    })

    const loaded = async () => (await owner.fetch('/api/core/probe/branding')).json()

    async function upload(body: BodyInit): Promise<string> {
        const headers = { 'Content-Type': 'image/png', 'X-File-Name': 'logo' }
        const uploaded = await owner.fetch('/api/files', { method: 'POST', headers, body })
        return ((await uploaded.json()) as { id: string }).id
    }

    test('gives the defaults, and then the row and the logo', async () => {
        expect(await loaded()).toEqual({ name: '', ...NO_LOGO, color: '#0d9488' })

        const row = { id: ORG_ROW_ID, name: 'Harbor Dental', brand_color: '#1E40AF' }
        await insert(owner, 'core/org_branding', { ...row, logo: await upload(PNG) })
        expect(await loaded()).toEqual({
            name: 'Harbor Dental',
            logo: [...PNG],
            logoType: 'image/png',
            color: '#1e40af',
        })
    })

    // The server does not know the bytes, so it stores the type that the client gave, and the schema takes the file
    test('gives no logo for text that a client sent as a picture', async () => {
        await update(owner, 'core/org_branding', ORG_ROW_ID, { logo: await upload(TEXT) })
        expect(await loaded()).toMatchObject({ name: 'Harbor Dental', ...NO_LOGO })
    })
})
