import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { type BrandingServer, loadBranding, readLogo } from '@tinycld/core/server/branding'
import { insert, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'
import { describe, expect, onTestFinished, test } from 'vitest'

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)
const NO_LOGO = { logo: null, logoType: null }

/** A server with one file of this type and size. `size` can differ from the size of `body`. */
function fakeServer(type: string, size: number, body: ReadableStream<Uint8Array>) {
    const warnings: string[] = []
    const ignore = () => {}
    const server: BrandingServer = {
        db: { get: () => Promise.reject(new Error('the database is gone')) },
        files: {
            get: async id => ({ file: { id, size, type, name: 'logo', createdAt: 0 }, body }),
        },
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
    test('gives the bytes and the type of a logo of exactly 2 MiB', async () => {
        const { server, warnings } = fakeServer('image/webp', 2 * 1024 * 1024, streamOf(PNG))
        expect(await readLogo(server, 'file')).toEqual({
            logo: new Uint8Array(PNG),
            logoType: 'image/webp',
        })
        expect(warnings).toEqual([])
    })

    test('gives none with no file, and asks for none', async () => {
        const { server, warnings } = fakeServer('image/png', 1, streamOf(PNG))
        const files = { get: () => Promise.reject(new Error('asked')) }
        expect(await readLogo({ ...server, files }, null)).toEqual(NO_LOGO)
        expect(warnings).toEqual([])
    })

    test.each([
        ['another type', 'image/svg+xml', 10],
        ['a file over 2 MiB', 'image/png', 2 * 1024 * 1024 + 1],
    ])('gives none for %s, closes the file and writes one line', async (_case, type, size) => {
        let isClosed = false
        const body = streamOf(PNG, () => {
            isClosed = true
        })
        const { server, warnings } = fakeServer(type, size, body)
        expect(await readLogo(server, 'file')).toEqual(NO_LOGO)
        expect(warnings).toEqual(['logo_refused'])
        expect(isClosed).toBe(true)
    })

    test('gives none and writes one line for a file that is gone, or that stops', async () => {
        const gone = fakeServer('image/png', 1, streamOf(PNG))
        const files = { get: () => Promise.reject(new Error('not_found')) }
        expect(await readLogo({ ...gone.server, files }, 'file')).toEqual(NO_LOGO)
        expect(gone.warnings).toEqual(['logo_unreadable'])

        const cut = new ReadableStream<Uint8Array>({
            pull: controller => controller.error(new Error('cut')),
        })
        const stopped = fakeServer('image/png', 1, cut)
        expect(await readLogo(stopped.server, 'file')).toEqual(NO_LOGO)
        expect(stopped.warnings).toEqual(['logo_unreadable'])
    })
})

test('loadBranding gives the defaults and writes one line when the row cannot be read', async () => {
    const { server, warnings } = fakeServer('image/png', 1, streamOf(PNG))
    expect(await loadBranding(server)).toEqual({ name: '', ...NO_LOGO, color: '#0d9488' })
    expect(warnings).toEqual(['branding_unreadable'])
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
test('loadBranding reads the row and the logo in the engine of the server', async () => {
    const app = makeScratchApp({})
    onTestFinished(() => app.remove())
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/branding-probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './branding-probe'\n")
    const server = await startServer({ app: app.dir, env: 'test-setup', binary: app.binary })
    onTestFinished(() => server.stop())
    const clients = testClients(server)
    onTestFinished(() => clients.close())
    const owner = await clients.signIn('owner')
    const loaded = async () => (await owner.fetch('/api/core/probe/branding')).json()

    expect(await loaded()).toEqual({ name: '', ...NO_LOGO, color: '#0d9488' })

    const headers = { 'Content-Type': 'image/png', 'X-File-Name': 'logo' }
    const uploaded = await owner.fetch('/api/files', { method: 'POST', headers, body: PNG })
    const { id: logo } = (await uploaded.json()) as { id: string }
    const row = { id: ORG_ROW_ID, name: 'Harbor Dental', logo, brand_color: '#1E40AF' }
    await insert(owner, 'core/org_branding', row)
    expect(await loaded()).toEqual({
        name: 'Harbor Dental',
        logo: [...PNG],
        logoType: 'image/png',
        color: '#1e40af',
    })
})
