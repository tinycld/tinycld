import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { connect, newId, type Row } from '@ferrobase/client'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { type FileServer, startFileServer } from '@tinycld/core/server/internal/test-files'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)

const branding = (values: Row = {}) => ({ id: ORG_ROW_ID, name: 'Harbor Dental', ...values })

async function upload(client: SignedInClient, type: string, body: BodyInit): Promise<string> {
    const headers = { 'Content-Type': type, 'X-File-Name': 'logo' }
    const answer = await client.fetch('/api/files', { method: 'POST', headers, body })
    expect(answer.ok, `upload: ${answer.status}`).toBe(true)
    return ((await answer.json()) as { id: string }).id
}

describe('a wrong value that is stored already', () => {
    let files: FileServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        files = await startFileServer()
        clients = testClients(files.server)
        owner = await clients.signIn('owner')
        // No write of the app can store it
        const [path] = globSync(join(files.directory, '*/db/data.sqlite'))
        // The server can write at this time, and with no `timeout` SQLite does not wait for the end of that write
        const database = new DatabaseSync(path, { timeout: 5_000 })
        database.exec(`UPDATE "core_org_branding" SET brand_color = 'teal'`)
        database.close()
    })

    afterAll(async () => {
        clients?.close()
        await files?.stop()
    })

    test('does not stop a change of another value', async () => {
        await update(owner, 'core/org_branding', ORG_ROW_ID, { name: 'Harbor' })
        const [row] = await rows(owner, 'core/org_branding')
        expect(row).toMatchObject({ name: 'Harbor', brand_color: 'teal' })
    })
})

// No client deletes the row, so each role that creates it needs a server of its own
describe.each(['owner', 'admin'] as const)('the branding, which an %s creates', role => {
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let manager: SignedInClient
    let member: SignedInClient
    let guest: SignedInClient

    beforeAll(async () => {
        // The one environment with the accounts and no row
        server = await startCoreServer('test-setup')
        clients = testClients(server)
        manager = await clients.signIn(role)
        member = await clients.signIn('member')
        guest = await clients.signIn('guest')
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
    })

    const stored = async (client: Client) => (await rows(client, 'core/org_branding'))[0]

    test('a member and a guest do not create the row', async () => {
        for (const client of [member, guest]) {
            await expect(insert(client, 'core/org_branding', branding())).rejects.toMatchObject(
                denied
            )
        }
    })

    test('the row has one id only', async () => {
        await expect(
            insert(manager, 'core/org_branding', branding({ id: newId() }))
        ).rejects.toMatchObject(denied)
        await expect(
            insert(manager, 'core/org_branding', branding({ brand_color: 'teal' }))
        ).rejects.toMatchObject({ code: 'rejected', reason: 'color_invalid', field: 'brand_color' })
        await insert(manager, 'core/org_branding', branding())
        await expect(
            insert(manager, 'core/org_branding', branding({ id: newId(), name: 'Second' }))
        ).rejects.toMatchObject(denied)
        expect(await rows(manager, 'core/org_branding')).toHaveLength(1)
    })

    test(`an ${role} updates each value`, async () => {
        const change = {
            name: 'Harbor',
            logo: await upload(manager, 'image/png', PNG),
            logo_crop: '{"x":0,"y":0,"zoom":1,"aspect":1}',
            brand_color: '#1e40af',
        }
        await update(manager, 'core/org_branding', ORG_ROW_ID, change)
        expect(await stored(manager)).toMatchObject(change)
    })

    test('the server corrects the texts of an update', async () => {
        await update(manager, 'core/org_branding', ORG_ROW_ID, {
            name: '  Harbor Dental ',
            brand_color: '#1E40AF',
        })
        expect(await stored(manager)).toMatchObject({
            name: 'Harbor Dental',
            brand_color: '#1e40af',
        })
    })

    test('the crop goes with its logo', async () => {
        const patch = (values: Row) => update(manager, 'core/org_branding', ORG_ROW_ID, values)
        const { logo, logo_crop } = await stored(manager)
        expect(logo).not.toBeNull()
        expect(logo_crop).not.toBeNull()
        await patch({ name: 'Harbor' })
        expect(await stored(manager)).toMatchObject({ name: 'Harbor', logo, logo_crop })

        const crop = '{"x":1,"y":1,"zoom":3,"aspect":1.5}'
        await patch({ logo_crop: crop })
        expect(await stored(manager)).toMatchObject({ logo, logo_crop: crop })

        await patch({ logo: null })
        expect(await stored(manager)).toMatchObject({ logo: null, logo_crop: null })
        await patch({ logo_crop: crop })
        expect(await stored(manager)).toMatchObject({ logo: null, logo_crop: null })
    })

    test('the server refuses a wrong value, and names its field', async () => {
        const before = await stored(manager)
        const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })
        await expect(
            update(manager, 'core/org_branding', ORG_ROW_ID, { brand_color: '#12zz45' })
        ).rejects.toMatchObject(refused('color_invalid', 'brand_color'))
        await expect(
            update(manager, 'core/org_branding', ORG_ROW_ID, { name: 'x'.repeat(256) })
        ).rejects.toMatchObject(refused('name_too_long', 'name'))
        const logo = await upload(manager, 'image/png', PNG)
        await expect(
            update(manager, 'core/org_branding', ORG_ROW_ID, { logo, logo_crop: '0,0,1' })
        ).rejects.toMatchObject(refused('crop_invalid', 'logo_crop'))
        expect(await stored(manager)).toEqual(before)
    })

    test('the schema takes the longest name, and refuses a text that is far too long', async () => {
        const { name: before } = await stored(manager)
        const set = (texts: Row) => update(manager, 'core/org_branding', ORG_ROW_ID, texts)
        const longest = '🦷'.repeat(255)
        await set({ name: longest })
        expect(await stored(manager)).toMatchObject({ name: longest })
        // Without a logo, the server drops the crop and does not look at it
        const logo = await upload(manager, 'image/png', PNG)
        for (const [field, bytes, others] of [
            ['name', 1024, {}],
            ['logo_crop', 1024, { logo }],
            ['brand_color', 64, {}],
        ] as const) {
            // The hook has the message for a person, and still answers for a text up to the limit of the schema
            const ofBytes = (count: number) => set({ ...others, [field]: 'x'.repeat(count) })
            await expect(ofBytes(bytes)).rejects.toMatchObject({ code: 'rejected', field })
            await expect(ofBytes(bytes + 1)).rejects.toMatchObject({ code: 'invalid_row', field })
        }
        await set({ name: before })
    })

    test('a member and a guest read the row and do not update it', async () => {
        for (const client of [member, guest]) {
            expect(await stored(client)).toEqual(await stored(manager))
            await expect(
                update(client, 'core/org_branding', ORG_ROW_ID, { name: 'x' })
            ).rejects.toMatchObject(denied)
        }
    })

    test('nobody deletes the row', async () => {
        for (const client of [manager, member, guest]) {
            await expect(remove(client, 'core/org_branding', ORG_ROW_ID)).rejects.toMatchObject(
                denied
            )
        }
    })

    test('a connection with no session reads and writes nothing', async () => {
        const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
        onTestFinished(() => connection.close())
        const nobody = { id: '', connection }
        const signedOut = { code: 'signed_out' }
        await expect(rows(nobody, 'core/org_branding')).rejects.toMatchObject(signedOut)
        await expect(insert(nobody, 'core/org_branding', branding())).rejects.toMatchObject(
            signedOut
        )
        await expect(
            update(nobody, 'core/org_branding', ORG_ROW_ID, { name: 'x' })
        ).rejects.toMatchObject(signedOut)
        await expect(remove(nobody, 'core/org_branding', ORG_ROW_ID)).rejects.toMatchObject(
            signedOut
        )
    })

    // The sign-in page and a share page show the logo with no session
    test('the logo and its thumbnail have a public address', async () => {
        const logo = await upload(manager, 'image/png', PNG)
        await update(manager, 'core/org_branding', ORG_ROW_ID, { logo })
        for (const path of [`/api/files/${logo}`, `/api/files/${logo}/thumb/256x256`]) {
            const answer = await server.fetch(path)
            expect(answer.status, path).toBe(200)
        }
        const next = await upload(manager, 'image/png', PNG)
        await update(manager, 'core/org_branding', ORG_ROW_ID, { logo: next })
        // A logo that was replaced must not stay public
        expect((await server.fetch(`/api/files/${logo}`)).status).toBe(404)
    })

    test('the logo is a PNG, JPEG or WebP image of at most 2 MiB', async () => {
        const invalid = { code: 'invalid_row' }
        const large = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)])
        for (const [type, body] of [
            ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
            ['text/plain', 'no picture'],
            ['image/png', large],
        ] as const) {
            const logo = await upload(manager, type, body)
            await expect(
                update(manager, 'core/org_branding', ORG_ROW_ID, { logo }),
                type
            ).rejects.toMatchObject(invalid)
        }
    })
})
