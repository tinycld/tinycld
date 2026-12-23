import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The public read of a web form, over HTTP. No hook lets a write make a definition that cannot be read, so a function
// of the copy of the app writes it raw.
const PROBE = `
import { rpc } from 'ferrobase:server'

rpc.define('core.probeBreak', async ({ id }, ctx) => {
    await ctx.admin.db.sql\`UPDATE core_forms SET definition = '"broken"' WHERE id = \${id}\`
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    const manifest = join(app.dir, 'packages/core/manifest.ts')
    const withSql = readFileSync(manifest, 'utf8').replace(
        "server: 'server/index.ts',",
        "server: 'server/index.ts',\n    capabilities: { sql: true },"
    )
    writeFileSync(manifest, withSql)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const definition = {
    version: 1,
    pages: [{ key: 'main', title: 'Order' }],
    // With each default of its schema, as the server stores it
    fields: [
        {
            key: 'email',
            label: 'Email',
            page: 'main',
            kind: 'text',
            width: 'full',
            hidden: false,
            required: false,
        },
    ],
    rules: [],
    defaults: {},
    submit: { required: ['email'] },
}

/** A published form, with what the test changes of its publication. */
async function publish(set: Row = {}) {
    const form = newId()
    const slug = `order_${form.toLowerCase()}`
    await insert(admin, 'core/forms', {
        id: form,
        host: 'core:web_form',
        name: 'Order',
        slug,
        definition,
        is_default: false,
        archived: false,
        position: 1,
    })
    const id = newId()
    await insert(admin, 'core/form_publications', { id, form, enabled: true, ...set })
    const found = (await rows(admin, 'core/form_publications')).find(row => row.id === id)
    return { id, form, slug, token: String(found?.token) }
}

const path = (token: string) => `/api/core/forms/public/${token}`

const UNAVAILABLE = {
    error: { code: 'form_unavailable', message: 'This form is not available' },
}

async function answerOf(response: Response) {
    return { status: response.status, body: await response.json() }
}

const unavailable = { status: 404, body: UNAVAILABLE }

describe('the read of a form', () => {
    test('gives a visitor with no session the form and a stamp', async () => {
        const { token, slug } = await publish({ confirmation: 'Done.', max_upload_mb: 7 })
        const shown = await server.fetch(path(token))
        expect(shown.status).toBe(200)
        expect(shown.headers.get('cache-control')).toBe('no-store')
        const body = await shown.json()
        expect(body).toEqual({
            name: 'Order',
            confirmation: 'Done.',
            slug,
            definition,
            requirePow: false,
            maxUploadMb: 7,
            stamp: expect.any(String),
            minDelayMs: 3000,
        })
        expect(body.stamp).not.toBe('')
    })

    test('a session changes nothing', async () => {
        const { token } = await publish()
        const { stamp: _, ...anonymous } = await (await server.fetch(path(token))).json()
        for (const role of ['admin', 'guest'] as const) {
            const user = await server.signIn({ role })
            const { stamp, ...signedIn } = await (await user.fetch(path(token))).json()
            expect(signedIn).toEqual(anonymous)
        }
    })

    test('an off, archived or unreadable form answers as an unknown link', async () => {
        const off = await publish({ enabled: false })
        const archived = await publish()
        await update(admin, 'core/forms', archived.form, { archived: true })
        const broken = await publish()
        await admin.connection.call('core.probeBreak', { id: broken.form })
        for (const token of ['nope', off.token, archived.token, broken.token]) {
            expect(await answerOf(await server.fetch(path(token))), token).toEqual(unavailable)
            expect(await answerOf(await server.fetch(`${path(token)}/challenge`))).toEqual(
                unavailable
            )
        }
    })

    test('a very long link is unknown', async () => {
        const token = 'a'.repeat(300)
        expect(await answerOf(await server.fetch(path(token)))).toEqual(unavailable)
        expect(await answerOf(await server.fetch(`${path(token)}/challenge`))).toEqual(unavailable)
    })

    // Ferrobase refuses these before the route runs, so the route cannot answer them
    test.each([
        ['a NUL', '%00'],
        ['a lone surrogate', '%ED%A0%80'],
        ['bytes that are no UTF-8', '%FF'],
    ])('a link with %s is a bad request', async (_case, token) => {
        for (const url of [path(token), `${path(token)}/challenge`]) {
            expect(await answerOf(await server.fetch(url))).toMatchObject({
                status: 400,
                body: { error: { code: 'invalid_request' } },
            })
        }
    })
})

describe('the challenge of a form', () => {
    test('is there only for a form that asks for a proof', async () => {
        const without = await publish()
        expect(await answerOf(await server.fetch(`${path(without.token)}/challenge`))).toEqual(
            unavailable
        )
        const asks = await publish({ require_pow: true })
        expect((await (await server.fetch(path(asks.token))).json()).requirePow).toBe(true)
        const shown = await server.fetch(`${path(asks.token)}/challenge`)
        expect(shown.status).toBe(200)
        expect(shown.headers.get('cache-control')).toBe('no-store')
        expect(await shown.json()).toEqual({
            algorithm: 'SHA-256',
            challenge: expect.stringMatching(/^[0-9a-f]{64}$/),
            salt: expect.stringMatching(/^[0-9a-f]{32}$/),
            maxnumber: 50000,
            token: expect.any(String),
        })
    })
})
