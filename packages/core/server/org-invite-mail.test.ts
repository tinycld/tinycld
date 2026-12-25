import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

// The server keeps its data here, with the mails that it does not send
const temporary = mkdtempSync(join(tmpdir(), 'tinycld-invite-mail-'))

let server: TestServer

beforeAll(async () => {
    vi.stubEnv('TMPDIR', temporary)
    server = await startCoreServer()
    vi.unstubAllEnvs()
})

afterAll(async () => {
    await server?.stop()
    rmSync(temporary, { recursive: true, force: true })
})

/** The mail of a new invite, as the server sends it, and the link of the answer. */
async function mailOfInvite(id: string, email: string, name?: string, from = server) {
    const owner = await from.signIn({ role: 'owner' })
    const answer = await owner.fetch('/api/auth/admin/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, email, name, role: 'member', sendMail: true }),
    })
    expect(answer.ok).toBe(true)
    const { invite } = await answer.json()
    return untilPasses(() => {
        const files = globSync('*/captured-mail.jsonl', { cwd: temporary })
        const mail = files
            .flatMap(file => readFileSync(join(temporary, file), 'utf8').split('\n'))
            .filter(line => line !== '')
            .map(line => JSON.parse(line))
            .find(({ to }) => to === email)
        expect(mail).toBeDefined()
        return { mail, link: invite.link as string }
    })
}

test('the mail of an invite tells what to do, until when, and what to do with a mistake', async () => {
    const { mail, link } = await mailOfInvite(
        '01JH00000000000000000000A1',
        'ann@example.test',
        'Ann Arbor'
    )
    const text = JSON.stringify(mail)
    expect(text).toContain('Hello Ann Arbor')
    expect(text).toContain(link)
    expect(text).toContain('password')
    expect(text).toContain('7 days')
    expect(text).toContain('did not expect')
    expect(text).not.toMatch(/\{[{%]/)
})

test('a server whose invites live for one day writes "1 day"', async () => {
    vi.stubEnv('TMPDIR', temporary)
    vi.stubEnv('FERROBASE_AUTH_INVITE_DAYS', '1')
    const shortLived = await startCoreServer().finally(() => vi.unstubAllEnvs())
    onTestFinished(() => shortLived.stop())
    const { mail } = await mailOfInvite(
        '01JH00000000000000000000A3',
        'cy@example.test',
        undefined,
        shortLived
    )
    expect(JSON.stringify(mail)).toContain('works for 1 day.')
})

/** All mails to the address up to now. */
const mailsTo = (email: string) =>
    globSync('*/captured-mail.jsonl', { cwd: temporary })
        .flatMap(file => readFileSync(join(temporary, file), 'utf8').split('\n'))
        .filter(line => line !== '' && JSON.parse(line).to === email)

// `useInviteMember` sends the invite again with the same id after a lost answer
test('a second invite with the same id makes no person and sends no mail', async () => {
    const id = '01JH00000000000000000000A4'
    const [email, other] = ['di@example.test', 'dora@example.test']
    const { link } = await mailOfInvite(id, email)
    const owner = await server.signIn({ role: 'owner' })
    const post = (path: string, body: object) =>
        owner.fetch(`/api/auth/admin/users${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        })
    for (const to of [email, other]) {
        const answer = await post('', { id, email: to, role: 'member', sendMail: true })
        expect(answer.status).toBe(409)
        expect(await answer.json()).toMatchObject({ error: { code: 'conflict' } })
    }
    // "Make a new link" sends no mail
    const again = await post(`/${id}/invite`, {})
    expect(again.ok).toBe(true)
    expect((await again.json()).invite.link).not.toBe(link)

    // The mails go out in their order, so this one is behind each mail of before
    await mailOfInvite('01JH00000000000000000000A5', 'last@example.test')
    expect(mailsTo(email)).toHaveLength(1)
    expect(mailsTo(other)).toHaveLength(0)
})

test('the mail of an invite with no name has a greeting too', async () => {
    const { mail } = await mailOfInvite('01JH00000000000000000000A2', 'bo@example.test')
    const text = JSON.stringify(mail)
    expect(text).toContain('Hello,')
    expect(text).not.toMatch(/none|null,/)
})
