import { resolve } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    makeFeatureApp,
    rows,
    type ScratchApp,
    testClients,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'

// A feature gives its own directory and those of its fixture packages. Two fixtures of core stand for them: one with
// routes and screens, and one that the server of the other does not need.
const here = import.meta.dirname
const linked = resolve(here, '../../../tests/fixtures/packages/sharestub')
const other = resolve(here, '../../../tests/fixtures/packages/notestub')

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    app = makeFeatureApp(linked, other)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('the server of the app runs the code of each directory', async () => {
    const opened = await fetch(`${server.url}/api/sharestub/share/open`, {
        method: 'POST',
        body: JSON.stringify({ token: 'x'.repeat(64) }),
    })
    expect(opened.status).toBe(404)
    expect(await opened.json()).toMatchObject({ error: { code: 'link_not_found' } })
    const clients = testClients(server)
    const member = await clients.signIn('member')
    const note = { id: newId(), title: 'Pear', owner: member.id }
    await insert(member, 'notestub/notes', note)
    expect((await rows(member, 'notestub/notes')).map(row => row.id)).toContain(note.id)
    clients.close()
})
