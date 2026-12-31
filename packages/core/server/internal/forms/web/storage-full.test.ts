import { newId } from '@ferrobase/client'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { remove, testClients } from '@tinycld/core/server/internal/schema-client'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    type FormsServer,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The files of visitors count in the storage limit of the organization.
const HOUR = 60 * 60 * 1000
const LIMIT = 100

let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: Awaited<ReturnType<ReturnType<typeof testClients>['signIn']>>

beforeAll(async () => {
    forms = await startFormsServer({
        FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES: String(LIMIT),
    })
    server = forms.server
    // At the start of a window of the limits, so that no test crosses into the next one
    const now = await server.clock.advance(0)
    await server.clock.advance(HOUR - (now % HOUR))
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

async function bodyWithFile(form: Form, stamp: string, bytes: number) {
    const clientId = newId()
    const challenge = await (await server.fetch(`${form.path}/challenge`)).json()
    const proof = await solveChallenge(challenge)
    const sent = await uploadFile(server, form, 'docs', {
        body: new Uint8Array(bytes),
        name: 'a.txt',
        stamp,
        client: clientId,
        headers: { 'X-Form-Proof': JSON.stringify(proof) },
    })
    expect(sent.status, await sent.clone().text()).toBe(200)
    const files: Record<string, string[]> = { docs: [String((await sent.json()).ticket)] }
    return { answers: { name: 'Ada' }, files, clientId, stamp, website: '', proof }
}

const used = () =>
    query(forms.directory, "SELECT bytes FROM core_storage_usage WHERE entry = 'core:'").map(
        row => row.bytes
    )

const stored = (form: Form) =>
    query(
        forms.directory,
        'SELECT id FROM core_form_submissions WHERE publication = ?',
        form.publication
    )

test('a full organization takes no file of a visitor, and tells nothing of itself', async () => {
    const form = await publishForm(admin, { require_pow: true })
    const stamp = await oldStamp(server, form)
    const large = await bodyWithFile(form, stamp, 80)
    expect((await submitForm(server, form, large)).status).toBe(200)
    expect(used()).toEqual([80])

    const second = await bodyWithFile(form, stamp, 60)
    const refused = await submitForm(server, form, second)
    expect(refused.status).toBe(507)
    // No number and no name of the organization
    expect(await refused.json()).toEqual({
        error: {
            code: 'storage_full',
            message:
                'This form cannot take files now. Send it without the files, or try again later.',
        },
    })
    expect(stored(form)).toHaveLength(1)
    expect(used()).toEqual([80])

    const withNone = await bodyWithFile(form, stamp, 1)
    withNone.files = {}
    expect((await submitForm(server, form, withNone)).status).toBe(200)
    expect(stored(form)).toHaveLength(2)

    const [first] = query(
        forms.directory,
        'SELECT submission FROM core_form_submission_files LIMIT 1'
    )
    await remove(admin, 'core/form_submissions', String(first.submission))
    expect(used()).toEqual([0])

    // The same request: the refusal used up neither its proof nor its ticket
    const again = await submitForm(server, form, second)
    expect(again.status, await again.clone().text()).toBe(200)
    expect(used()).toEqual([60])
})
