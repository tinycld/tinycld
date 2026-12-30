import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { newId, type Row } from '@ferrobase/client'
import { type Client, insert, rows, update } from '@tinycld/core/server/internal/schema-client'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { app, connectAs, coreBinary } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'

// The sites of a form on a server with an https public URL, and after the operator changed the public URL. A test server
// sets its own public URL, so these tests use the server of an installation.
const PUBLICATIONS = 'core/form_publications'
const HTTPS_URL = 'https://forms.tinycld.example'

const binary = coreBinary()
const data = mkdtempSync(join(tmpdir(), 'tinycld-frame-origins-'))
let prebuilt: string
let server: Awaited<ReturnType<typeof serve>>
let admin: Client
const adminId = newId()
/** Saved while the server used http, so the server of the tests does not accept each site of them now. */
let mixed: string
let closed: string

function auth(publicUrl: string, command: string[]) {
    const { status, stdout, stderr } = spawnSync(binary, ['auth', ...command, '--data', data], {
        encoding: 'utf8',
        input: 'correct horse battery staple',
        env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: publicUrl },
    })
    if (status !== 0) throw new Error(`${command.join(' ')}\n${stdout}\n${stderr}`)
    return stdout.trim()
}

async function serve(publicUrl: string) {
    const at = ['--data', data, '--port', '0', '--public-url', publicUrl]
    const child = spawn(binary, ['serve', '--app', app, '--prebuilt', prebuilt, ...at])
    const ended = once(child, 'close')
    const lines: string[] = []
    createInterface({ input: child.stderr }).on('line', line => lines.push(line))
    const url = await new Promise<string>((resolve, reject) => {
        child.once('close', code => {
            reject(new Error(`serve ended with ${code}\n${lines.slice(-50).join('\n')}`))
        })
        createInterface({ input: child.stdout }).on('line', line => {
            const event = JSON.parse(line)
            if (event.event === 'ready') resolve(event.url)
        })
    })
    const stop = async () => {
        child.kill('SIGTERM')
        await ended
    }
    return { url, publicUrl, stop }
}

async function signIn(): Promise<Client> {
    const token = auth(server.publicUrl, ['token', '--user', adminId])
    return { id: adminId, connection: await connectAs(server, { token }) }
}

async function publish(set: Row) {
    const form = newId()
    await insert(admin, 'core/forms', {
        id: form,
        host: 'core:web_form',
        name: 'Order',
        slug: `order_${form.toLowerCase()}`,
        definition: {
            version: 1,
            pages: [{ key: 'main', title: 'Order' }],
            fields: [],
            rules: [],
        },
        is_default: false,
        archived: false,
        position: 1,
    })
    const id = newId()
    await insert(admin, PUBLICATIONS, { id, form, ...set })
    return id
}

async function read(id: string) {
    const found = (await rows(admin, PUBLICATIONS)).find(row => row.id === id)
    if (found === undefined) throw new Error(`no publication ${id}`)
    return found
}

async function frameRuleOf(id: string) {
    const { token } = await read(id)
    const page = await fetch(`${server.url}/p/forms/${token}`, {
        headers: { Accept: 'text/html' },
    })
    expect(page.status).toBe(200)
    const policy = page.headers.get('content-security-policy') ?? ''
    const sites = policy.split(';').find(part => part.trim().startsWith('frame-ancestors'))
    return sites?.trim()
}

beforeAll(async () => {
    prebuilt = await serverBuild(inject('serverBuildDir'), binary)
    server = await serve('http://forms.tinycld.example')
    const person = ['--id', adminId, '--email', 'admin@example.test', '--role', 'admin']
    auth(server.publicUrl, ['create-user', ...person, '--password-stdin'])
    admin = await signIn()
    mixed = await publish({ allowed_domains: 'http://a.example https://b.example' })
    closed = await publish({ allowed_domains: 'http://a.example' })
    admin.connection.close()
    await server.stop()
    server = await serve(HTTPS_URL)
    admin = await signIn()
})

afterAll(async () => {
    admin?.connection.close()
    await server?.stop()
    rmSync(data, { recursive: true, force: true })
})

const refused = (message: string) => ({
    code: 'rejected',
    reason: 'invalid_origin',
    field: 'allowed_domains',
    message,
})

const sameSite = (origin: string) =>
    refused(
        `"${origin}" is on the same site as this server, so it cannot show the form. Use a website on another site, or remove it.`
    )

const notSecure = (origin: string) =>
    refused(
        `"${origin}" uses http, but this server uses https. Write its address with https://, or remove it.`
    )

describe('the sites of a form on an https server', () => {
    test.each([
        'https://www.tinycld.example',
        'http://tinycld.example',
    ])('a page of the same site is refused: %s', async origin => {
        const sites = `https://b.example ${origin}`
        await expect(publish({ allowed_domains: sites })).rejects.toMatchObject(sameSite(origin))
    })

    test('an http site is refused, at a create and at a change of the list', async () => {
        const origin = 'http://c.example'
        await expect(publish({ allowed_domains: origin })).rejects.toMatchObject(notSecure(origin))
        const id = await publish({ allowed_domains: 'https://b.example' })
        await expect(
            update(admin, PUBLICATIONS, id, { allowed_domains: `https://b.example ${origin}` })
        ).rejects.toMatchObject(notSecure(origin))
        expect(await read(id)).toMatchObject({ allowed_domains: 'https://b.example' })
    })
})

describe('a stored list with a site that is not accepted now', () => {
    test('does not stop a change of another field', async () => {
        for (const enabled of [true, false]) {
            await update(admin, PUBLICATIONS, mixed, { enabled })
            expect(await read(mixed)).toMatchObject({
                enabled,
                allowed_domains: 'http://a.example https://b.example',
            })
        }
    })

    test('lets the other sites of the list show the form', async () => {
        expect(await frameRuleOf(mixed)).toBe('frame-ancestors https://b.example')
    })

    test('lets no site show the form when it has no other one', async () => {
        expect(await frameRuleOf(closed)).toBe("frame-ancestors 'none'")
    })
})
