import { spawn, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import {
    type AddressInfo,
    createServer as createTcpServer,
    type Server,
    type Socket,
} from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, newId, type Row } from '@ferrobase/client'
import { EMAILS, POSTS } from '@tinycld/core/server/internal/automation/limits'
import type { ActionResult } from '@tinycld/core/server/internal/automation/runs'
import { type Client, insert, remove, rows } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs, untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

// `widgets` is a real package with a field that a member may not read. It gives its own objects through a global, to
// the code below that has the objects of core too: the packages of an app share the globals.
const PROBE = `
import { auth, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'

/** Holds an action at the place that a test names, until the test takes the name away. */
async function hold(place) {
    if ((await kv.get('hold')) !== place) return
    await kv.set('held', true)
    while ((await kv.get('hold')) === place) {}
}

provideWebhookSource('inbox', {
    secret: async () => 'the secret of the inbox',
    handle: delivery => kv.set('inbox', delivery),
})

globalThis.provideWidgets = server =>
    provideAutomation(
        'widgets',
        {
            triggers: [
                { id: 'part-added', label: 'Added', collection: 'widgets/parts', on: 'create', fields: ['title', 'pin', 'whole'] },
                { id: 'part-gone', label: 'Gone', collection: 'widgets/parts', on: 'delete', fields: ['title'] },
                { id: 'person-added', label: 'A person', collection: 'users', on: 'create', fields: ['name', 'username'] },
            ],
            actions: [
                {
                    id: 'set-count',
                    label: 'Count',
                    kind: 'record-op',
                    collection: 'widgets/parts',
                    op: { type: 'update', target: 'trigger-record', set: { count: { param: 'count' } } },
                    params: [{ key: 'count', field: 'count', label: 'Count' }],
                },
                {
                    id: 'retitle',
                    label: 'Retitle',
                    kind: 'record-op',
                    collection: 'widgets/parts',
                    op: { type: 'update', target: 'trigger-record', set: { title: { param: 'title' } } },
                    params: [{ key: 'title', field: 'title' }],
                },
            ],
        },
        {
            server,
            schema: {
                'widgets/parts': {
                    fields: {
                        title: { type: 'text' },
                        pin: { type: 'text', hasReadRule: true },
                        owner: { type: 'relation', target: 'users' },
                        whole: { type: 'relation', target: 'widgets/parts' },
                        count: { type: 'number' },                    },
                },
                users: { fields: { name: { type: 'text' }, username: { type: 'text', hasReadRule: true } } },
            },
            triggers: {
                'part-added': {
                    async onRun({ rule, runId, matched, failed, limitReached }, { db }) {
                        const key = 'ended:' + rule.id
                        const notice = { matched, failed, limitReached }
                        // The jobs of two runs can call at the same time
                        await db.transaction(async () => kv.set(key, [...((await kv.get(key)) ?? []), notice]), {
                            key: 'ended-' + runId,
                        })
                    },
                },
            },
            sendGuards: {
                async 'widgets/parts'(record) {
                    // A value of the store has a limit of size
                    await kv.set('guarded', { ...record, title: record.title.slice(0, 100) })
                    await hold('guard')
                    if (record.title === 'throws') throw new Error('the pin is ' + record.pin)
                    return record.title === 'automatic' ? 'This part is automatic.' : null
                },
                async users() {
                    await hold('person')
                    return null
                },
            },
            recordLabels: {
                async 'widgets/parts'({ title }) {
                    await hold('label')
                    return title
                },
            },
        }
    )

rpc.define('core.probeOutgoing', async ({ op, key, id, count, value }, ctx) => {
    if (op === 'get') return kv.get(key)
    if (op === 'set') return kv.set(key, value)
    if (op === 'delete') return kv.delete(key)
    if (op === 'remove user') return void (await auth.admin.remove(id))
    if (op === 'runs') return ctx.admin.db.find('core/rule_runs', { where: { rule: { _eq: id } } })
    if (op === 'fill') return kv.set(key, Array(count).fill(Date.now()))
    if (op === 'forget') return ctx.admin.db.transaction(async tx => {
        for (const row of await tx.find('core/rule_secrets', { where: { rule: { _eq: id } } })) await tx.delete('core/rule_secrets', row.id)
    })
})
`
const WIDGETS_SCHEMA = `
import { and, collection, defineSchema, eq, inList, int, ne, or, relation, text, user } from '@ferrobase/client/schema'
const isBoss = () => inList(user.role, ['owner', 'admin'])
export default defineSchema({
    parts: collection({
        fields: { title: text(), pin: text(), owner: relation('users'), whole: relation('parts'), count: int() },
        rules: { read: row => or(eq(row.owner, user.id), isBoss()), create: () => and(), update: row => ne(row.title, 'denied'), delete: () => and() },
        fieldRules: { pin: { read: isBoss, write: () => and() } },
    }),
})
`
const WIDGETS_SERVER = `
import { db, hooks, reject, rpc } from 'ferrobase:server'
globalThis.provideWidgets({ db, hooks, rpc })
hooks.beforeCommit('widgets/parts', ({ changes }) => {
    if (changes.some(({ old, record }) => old && record?.title.endsWith('!'))) {
        throw reject('bad_title', 'A title has no mark at its end.', { field: 'title' })
    }
})
`

const LOOPBACK = { FERROBASE_FETCH_ALLOW_CIDR: '127.0.0.1/32' }

let app: ScratchApp
let prebuilt: string
const endings: (() => unknown)[] = []

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': WIDGETS_SCHEMA, 'server/index.ts': WIDGETS_SERVER })
    endings.push(app.remove)
    addPage(app)
    for (const path of ['users.ts', 'migrations']) {
        cpSync(join(import.meta.dirname, '../../../../..', path), join(app.dir, path), {
            recursive: true,
        })
    }
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    prebuilt = join(app.dir, '../build')
    app.run(['build', '--out', prebuilt, '--no-minify'])
})

afterAll(async () => {
    for (const end of endings.reverse()) await end()
})

/** Listens on a free port of this machine until the end of the file. */
async function listen(server: Server) {
    const sockets = new Set<Socket>()
    server.on('connection', socket => {
        sockets.add(socket)
        // The server under test can drop a connection in the middle of an answer
        socket.on('error', () => socket.destroy())
        socket.on('close', () => sockets.delete(socket))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    endings.push(() => {
        for (const socket of sockets) socket.destroy()
        server.close()
    })
    return (server.address() as AddressInfo).port
}

interface Received {
    raw: string
    body: unknown
    method: string | undefined
    path: string | undefined
    headers: IncomingHttpHeaders
}

async function httpServer(answer: (response: ServerResponse) => void = response => response.end()) {
    const requests: Received[] = []
    const server = createServer(async (request, response) => {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(chunk)
        const raw = Buffer.concat(chunks).toString()
        const { method, url: path, headers } = request
        requests.push({ raw, body: raw && JSON.parse(raw), method, path, headers })
        answer(response)
    })
    const port = await listen(server)
    return { requests, port, url: `http://127.0.0.1:${port}` }
}

interface Mail {
    to: string[]
    data: string
}

/** The text of a mail with one part, without its encoding for the way. */
function textOfMail(data: string) {
    const end = data.indexOf('\n\n')
    const [head, body] = [data.slice(0, end), data.slice(end + 2).trimEnd()]
    const [, encoding = ''] = head.match(/^Content-Transfer-Encoding: *(\S+)/im) ?? []
    if (encoding === 'base64') return Buffer.from(body, 'base64').toString()
    if (encoding !== 'quoted-printable') return body
    const bytes = body
        .replaceAll('=\n', '')
        .replace(/=([0-9A-F]{2})/g, (_escaped, hex) =>
            String.fromCharCode(Number.parseInt(hex, 16))
        )
    return Buffer.from(bytes, 'latin1').toString()
}

/** It refuses the address `refused@x.test`. A silent one takes a connection and says nothing. */
async function smtpServer({ isSilent = false } = {}) {
    const smtp = { messages: [] as Mail[], connections: 0, port: 0 }
    const server = createTcpServer(socket => {
        smtp.connections += 1
        if (isSilent) return
        const say = (line: string) => socket.write(`${line}\r\n`)
        let mail: Mail = { to: [], data: '' }
        let isData = false
        say('220 test')
        createInterface({ input: socket }).on('line', line => {
            if (isData) {
                if (line !== '.') {
                    mail.data += `${line}\n`
                    return
                }
                isData = false
                if (mail.data.includes('LOSTY')) return void socket.destroy()
                if (mail.data.includes('SPAMMY')) {
                    mail = { to: [], data: '' }
                    return void say('554 5.7.1 content refused')
                }
                smtp.messages.push(mail)
                mail = { to: [], data: '' }
                say('250 ok')
                return
            }
            const [command = ''] = line.toUpperCase().split(/[ :]/)
            if (command === 'RCPT') {
                const [, address = ''] = line.match(/<(.*)>/) ?? []
                if (address === 'refused@x.test') return void say('550 no such person')
                if (address === 'later@x.test') return void say('450 4.1.2 try again later')
                mail.to.push(address)
            }
            if (command === 'DATA') {
                isData = true
                return void say('354 go on')
            }
            if (command === 'QUIT') {
                say('221 bye')
                socket.end()
                return
            }
            say('250 ok')
        })
    })
    smtp.port = await listen(server)
    return smtp
}

const mailTo = ({ port }: { port: number }, sendsPerMinute = 1000) => ({
    FERROBASE_MAIL_TRANSPORT: 'smtp',
    FERROBASE_MAIL_FROM: 'cloud@x.test',
    FERROBASE_MAIL_SMTP_HOST: '127.0.0.1',
    FERROBASE_MAIL_SMTP_PORT: String(port),
    FERROBASE_MAIL_SMTP_SECURITY: 'none',
    FERROBASE_MAIL_SENDS_PER_MINUTE: String(sendsPerMinute),
})

type Action = { uid: string; ref: string; params: Record<string, string> }
const emailTo = (to: string, params: Record<string, string> = {}): Action => ({
    uid: 'a',
    ref: 'core:send-email',
    params: { to, subject: 'About {{title}}', body: 'It is here.', ...params },
})
const webhookTo = (url: string, params: Record<string, string> = {}): Action => ({
    uid: 'a',
    ref: 'core:post-webhook',
    params: { url, ...params },
})

type Run = Row & { id: string; results: ActionResult[]; finished_at: number | null }

async function makeRule(client: Client, action: Action, values: Row = {}) {
    const rule = {
        id: newId(),
        name: 'my rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'widgets:part-added',
        conditions: { match: 'all', groups: [] },
        actions: [action],
        ...values,
    }
    await insert(client, 'core/rules', rule)
    return rule
}

const part = (client: Client, values: Row = {}) => ({
    id: newId(),
    title: 'a part',
    owner: client.id,
    ...values,
})

/** Makes the parts in one transaction. */
const fire = ({ connection }: Client, parts: Row[]) =>
    connection.write(parts.map(row => ({ op: 'insert', collection: 'widgets/parts', row })))

async function runsOf(client: Client, ruleId: string) {
    const all = (await rows(client, 'core/rule_runs')) as Run[]
    return all.filter(({ rule }) => rule === ruleId).sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** The results of the actions of the rule, when `count` runs have ended. */
const resultsOf = (client: Client, ruleId: string, count = 1) =>
    untilPasses(async () => {
        const runs = await runsOf(client, ruleId)
        expect(runs.filter(run => run.finished_at !== null)).toHaveLength(count)
        return runs.flatMap(({ results }) => results)
    })

/**
 * The result of the action for a new part. The rule is gone after it, so that the next part does not start it. The job
 * of an earlier part can run after the rule is there, and the rule then has a run for that part too.
 */
async function run(client: Client, action: Action, values: Row = {}, rule: Row = {}) {
    const { id } = await makeRule(client, action, rule)
    const row = part(client, values)
    await fire(client, [row])
    const [result] = await untilPasses(async () => {
        const own = (await runsOf(client, id)).filter(({ record_id }) => record_id === row.id)
        expect(own).toMatchObject([{ finished_at: expect.any(Number) }])
        return own.flatMap(({ results }) => results)
    })
    await remove(client, 'core/rules', id)
    return result
}

const probe = ({ connection }: Client, args: Record<string, unknown>) =>
    connection.call('core.probeOutgoing', args) as Promise<unknown>

interface Ended {
    matched: boolean
    failed: boolean
    limitReached: boolean
}

/** What `onRun` got of the rule, when it got `count` notices. */
const endedOf = (client: Client, ruleId: string, count: number) =>
    untilPasses(async () => {
        const ended = (await probe(client, { op: 'get', key: `ended:${ruleId}` })) as Ended[] | null
        expect(ended).toHaveLength(count)
        return ended ?? []
    })

/** Fills an hour but for a few places, so that a test is as fast with each limit. Gives the number of free places. */
async function leaveFree(client: Client, hour: string, { count }: { count: number }) {
    const free = Math.min(5, count)
    await probe(client, { op: 'fill', key: `budget:${hour}`, count: count - free })
    return free
}

function dataDirectory() {
    const data = mkdtempSync(join(tmpdir(), 'tinycld-outgoing-'))
    endings.push(() => rmSync(data, { recursive: true, force: true }))
    return data
}

/** A test server sends no mail and loses its data at its end, so these tests use the server of a real installation. */
async function serve(
    env: Record<string, string>,
    {
        data = dataDirectory(),
        publicUrl = 'http://127.0.0.1',
    }: { data?: string; publicUrl?: string } = {}
) {
    const at = ['--data', data, '--port', '0', '--public-url', publicUrl]
    // Nothing moves the clock of this server, and a job that fails its first try on a busy machine would wait for 10 s
    const retry = ['--job-retry-base-ms', '500']
    const args = ['serve', '--app', app.dir, '--prebuilt', prebuilt, ...at, ...retry]
    const child = spawn(app.binary, args, { env: { ...process.env, ...env } })
    const closed = once(child, 'close')
    const connections: Connection[] = []
    const stop = async () => {
        for (const connection of connections) connection.close()
        child.kill('SIGTERM')
        await closed
    }
    endings.push(stop)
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

    function auth(command: string[]) {
        const { status, stdout, stderr } = spawnSync(
            app.binary,
            ['auth', ...command, '--data', data],
            { encoding: 'utf8', input: 'correct horse battery staple' }
        )
        if (status !== 0) throw new Error(`${command.join(' ')}\n${stdout}\n${stderr}`)
        return stdout.trim()
    }

    /** A client of a user that is there. */
    async function connect(id: string): Promise<Client> {
        const connection = await connectAs({ url }, { token: auth(['token', '--user', id]) })
        connections.push(connection)
        return { id, connection }
    }

    async function signIn(role = 'member', values: string[] = []) {
        const id = newId()
        const email = `${id.toLowerCase()}@example.test`
        auth([
            ...['create-user', '--id', id, '--email', email, '--role', role],
            ...values,
            '--password-stdin',
        ])
        return connect(id)
    }

    return { url, signIn, connect, stop, log: () => lines }
}

describe('on a server that reaches the test servers', () => {
    let smtp: Awaited<ReturnType<typeof smtpServer>>
    let hook: Awaited<ReturnType<typeof httpServer>>
    let boss: Client
    let member: Client
    let signIn: Awaited<ReturnType<typeof serve>>['signIn']
    let url: string
    let data: string

    beforeAll(async () => {
        smtp = await smtpServer()
        hook = await httpServer()
        data = dataDirectory()
        ;({ signIn, url } = await serve({ ...LOOPBACK, ...mailTo(smtp) }, { data }))
        boss = await signIn('owner')
    })

    // The rules of one member do not run for the parts of the next one
    beforeEach(async () => {
        member = await signIn()
    })

    const lastMail = () => smtp.messages.at(-1)
    const lastPost = () => hook.requests.at(-1)

    describe('core:send-email', () => {
        test('sends one plain text to one address, with the values of the record', async () => {
            const action = emailTo('{{title}}@x.test', { body: 'Hello <b>{{title}}</b>' })
            expect(await run(member, action, { title: 'ada' })).toEqual({
                ref: 'core:send-email',
                status: 'ok',
            })
            expect(lastMail()?.to).toEqual(['ada@x.test'])
            expect(lastMail()?.data).toMatch(/^Subject: About ada$/m)
            expect(lastMail()?.data).not.toContain('text/html')
            expect(lastMail()?.data).toContain('Hello <b>ada</b>')
            // An answering machine does not answer such a mail, so its answer cannot start the rule again
            expect(lastMail()?.data).toMatch(/^Auto-Submitted: auto-generated$/m)
        })

        test('has the mark of a rule, with the host of this server', async () => {
            expect(await run(member, emailTo('ada@x.test'))).toMatchObject({ status: 'ok' })
            expect(lastMail()?.data).toMatch(/^X-TinyCld-Loop: 127\.0\.0\.1$/m)
        })

        test('the mark has the port of the public address', async () => {
            const other = await serve(mailTo(smtp), { publicUrl: 'http://127.0.0.1:8443' })
            const person = await other.signIn()
            expect(await run(person, emailTo('port@x.test'))).toMatchObject({ status: 'ok' })
            expect(lastMail()?.to).toEqual(['port@x.test'])
            expect(lastMail()?.data).toMatch(/^X-TinyCld-Loop: 127\.0\.0\.1:8443$/m)
            await other.stop()
        })

        test('a value cannot add a header or a recipient', async () => {
            const title = 'x\r\nBcc: eve@x.test\u2028y'
            expect(await run(member, emailTo('ada@x.test'), { title })).toMatchObject({
                status: 'ok',
            })
            expect(lastMail()?.to).toEqual(['ada@x.test'])
            expect(lastMail()?.data).toMatch(/^Subject: About x Bcc: eve@x\.test y$/m)
            expect(lastMail()?.data).not.toMatch(/^Bcc:/m)
        })

        test('a long subject loses its end, and an empty one gets a text', async () => {
            await run(member, emailTo('ada@x.test', { subject: ' {{title}} ' }), { title: ' ' })
            expect(lastMail()?.data).toMatch(/^Subject: \(no subject\)$/m)
            const title = 'long '.repeat(200)
            expect(await run(await signIn(), emailTo('ada@x.test'), { title })).toMatchObject({
                status: 'ok',
            })
        })

        test('goes to exactly one address', async () => {
            const before = smtp.connections
            // The value of the record is the cause, so the action is skipped
            const refused = {
                ref: 'core:send-email',
                status: 'skipped',
                message: 'The recipient is not one email address.',
            }
            const none = ['a@x.test, b@x.test', 'a@x.test;b@x.test', 'Ada <a@x.test>', 'a', '']
            for (const to of [...none, 'a@x.test\nb@x.test']) {
                const result = await run(member, emailTo('{{title}}'), { title: to })
                expect(result, to).toEqual(refused)
            }
            expect(await run(member, emailTo('a@x.test;b@x.test'))).toEqual({
                ...refused,
                status: 'error',
            })
            expect(smtp.connections).toBe(before)
        })

        // Our check takes this address, and `mail.send` answers `invalid_email`
        test('an address that only the mail server refuses is no address either', async () => {
            const local = 'a'.repeat(65)
            const action = emailTo('{{title}}@x.test', { subject: 'New' })
            expect(await run(member, action, { title: local })).toEqual({
                ref: 'core:send-email',
                status: 'skipped',
                message: 'The recipient is not one email address.',
            })
            expect(await run(member, emailTo(`${local}@x.test`, { subject: 'New' }))).toEqual({
                ref: 'core:send-email',
                status: 'error',
                message: 'The email could not be sent.',
            })
        })

        test('says that the mail server refused it, and not why', async () => {
            expect(await run(member, emailTo('refused@x.test', { subject: 'New' }))).toEqual({
                ref: 'core:send-email',
                status: 'error',
                message: 'The mail server refused this email.',
            })
        })

        // Another person can choose the size, and an error would count as a failure of the rule
        // No Latin text is too long: an action gets 1,000,000 characters at most, and the rule has about 300,000
        test.each([
            ['not Latin', '漢', 40, 349_524],
            // The limit is inside a pair of surrogates
            ['of pairs', '😀', 30, 262_143],
        ])('loses the end of a text that is too long, %s', async (_what, char, copies, count) => {
            const body = '{{title}}'.repeat(copies)
            // The check of the package keeps the record in one value of `kv`, which has at most 64 KiB
            const title = char.repeat(10_000)
            const action = emailTo('ada@x.test', { subject: 'Long', body })
            expect(await run(member, action, { title })).toEqual({
                ref: 'core:send-email',
                status: 'ok',
            })
            const text = textOfMail(lastMail()?.data ?? '')
            expect(text === `${char.repeat(count)}…`, text.slice(-10)).toBe(true)
        })

        test('a subject from a text with many line ends is sent', async () => {
            const action = emailTo('ada@x.test', { subject: '{{title}}'.repeat(5) })
            expect(await run(member, action, { title: 'a\n'.repeat(20_000) })).toMatchObject({
                status: 'ok',
            })
            expect(lastMail()?.data).toMatch(/^Subject: a a a a/m)
        })

        test('the package of the record can say no', async () => {
            const before = smtp.connections
            const action = emailTo('ada@x.test')
            expect(await run(member, action, { title: 'automatic' })).toMatchObject({
                status: 'skipped',
                message: 'This part is automatic.',
            })
            // No text of the error: it can have a value that the author may not see
            expect(await run(member, action, { title: 'throws', pin: '1234' })).toMatchObject({
                status: 'error',
                message: 'The check of this email failed, so it was not sent.',
            })
            expect(smtp.connections).toBe(before)
        })

        test('the check of the package gets the record as the rule may see it', async () => {
            const guarded = () => probe(boss, { op: 'get', key: 'guarded' }) as Promise<Row>
            await run(member, emailTo('ada@x.test'), { pin: '1234' })
            expect(await guarded()).toMatchObject({ title: 'a part', owner: member.id })
            expect(await guarded()).not.toHaveProperty('pin')
            await run(boss, emailTo('ada@x.test'), { pin: '1234' }, { scope: 'org' })
            expect(await guarded()).toMatchObject({ pin: '1234' })
        })

        test('is not sent when the check of the package has no record', async () => {
            const before = smtp.connections
            const row = part(member)
            await fire(member, [row])
            const { id } = await makeRule(member, emailTo('ada@x.test'), {
                trigger_ref: 'widgets:part-gone',
            })
            await member.connection.write([
                { op: 'delete', collection: 'widgets/parts', id: row.id },
            ])
            expect(await resultsOf(member, id)).toMatchObject([
                { status: 'skipped', message: 'The record of this email is not there now.' },
            ])
            expect(smtp.connections).toBe(before)
        })

        test('a rule has its limit for one hour, and a skipped one takes no place', async () => {
            const rule = await makeRule(member, emailTo('limit@x.test'))
            const mails = () => smtp.messages.filter(({ to }) => to[0] === 'limit@x.test').length
            const free = await leaveFree(member, `email:rule:${rule.id}`, EMAILS.ofRule)
            await fire(member, [part(member, { title: 'automatic' })])
            await fire(
                member,
                Array.from({ length: free + 1 }, () => part(member))
            )
            const results = await resultsOf(member, rule.id, free + 2)
            expect(results.map(({ status }) => status).sort()).toEqual([
                ...Array(free).fill('ok'),
                'skipped',
                'skipped',
            ])
            // The events of one transaction can run in another order
            expect(results).toContainEqual({
                ref: 'core:send-email',
                status: 'skipped',
                message: EMAILS.ofRule.reached,
                limitReached: true,
            })
            expect(mails()).toBe(free)
            // `onRun` hears of the limit, and not of the skip of the package
            const notices = await endedOf(member, rule.id, free + 2)
            expect(notices.filter(({ limitReached }) => limitReached)).toEqual([
                { matched: true, failed: false, limitReached: true },
            ])
            // Each rule has its own limit. The person can have the same number, so that hour starts again
            await probe(member, { op: 'fill', key: `budget:email:person:${member.id}`, count: 0 })
            expect(await run(member, emailTo('other@x.test'))).toMatchObject({ status: 'ok' })
        })

        test('all the rules of a person share a limit, also when they are made again', async () => {
            const overLimit = {
                ref: 'core:send-email',
                status: 'skipped',
                message: EMAILS.ofPerson.reached,
                limitReached: true,
            }
            const free = await leaveFree(member, `email:person:${member.id}`, EMAILS.ofPerson)
            const rules: { id: string }[] = []
            for (let count = 0; count < free + 2; count++) {
                rules.push(await makeRule(member, emailTo('person@x.test')))
            }
            await fire(member, [part(member)])
            const results: ActionResult[] = []
            for (const { id } of rules) results.push(...(await resultsOf(member, id)))
            expect(results.filter(({ status }) => status === 'ok')).toHaveLength(free)
            expect(results.filter(({ status }) => status !== 'ok')).toEqual([overLimit, overLimit])
            for (const { id } of rules) await remove(member, 'core/rules', id)
            expect(await run(member, emailTo('person@x.test'))).toEqual(overLimit)

            // The limit is of this person only, and a rule of the organization has only its own
            const other = await signIn()
            expect(await run(other, emailTo('ada@x.test'))).toMatchObject({ status: 'ok' })
            const { count } = EMAILS.ofPerson
            await probe(boss, { op: 'fill', key: `budget:email:person:${boss.id}`, count })
            expect(await run(boss, emailTo('ada@x.test'))).toEqual(overLimit)
            expect(await run(boss, emailTo('ada@x.test'), {}, { scope: 'org' })).toMatchObject({
                status: 'ok',
            })
            await probe(boss, { op: 'fill', key: `budget:email:person:${boss.id}`, count: 0 })
        })

        test('a rule with no recipient is not saved', async () => {
            await expect(makeRule(member, emailTo(' '))).rejects.toMatchObject({
                reason: 'param_required',
                field: 'actions.0.params.to',
            })
        })
    })

    describe('core:post-webhook', () => {
        const OK = { ref: 'core:post-webhook', status: 'ok' }

        test('posts the visible values and the rule, with a signature of the bytes', async () => {
            const action = webhookTo(`${hook.url}/in`, { secret: 'k1' })
            const rule = await makeRule(boss, action, {
                scope: 'org',
                trigger_ref: 'widgets:person-added',
                // The hook of a user from before can run after the save of the rule, and starts it too
                conditions: {
                    match: 'all',
                    groups: [
                        {
                            match: 'all',
                            conditions: [{ field: 'username', op: 'equals', value: 'ada' }],
                        },
                    ],
                },
            })
            await signIn('member', ['--name', 'Ada', '--username', 'ada'])
            await untilPasses(async () => {
                const matched = (await runsOf(boss, rule.id)).filter(run => run.matched)
                expect(matched).toMatchObject([{ results: [OK] }])
            })
            const post = lastPost()
            expect(post).toMatchObject({ method: 'POST', path: '/in' })
            expect(post?.body).toEqual({
                collection: 'users',
                record: { name: 'Ada', username: 'ada' },
                rule: { id: rule.id, name: rule.name },
            })
            // The id is of the run and the place of the action, so it is the same when the step runs again
            const matched = (await runsOf(boss, rule.id)).find(run => run.matched)
            const id = `${matched?.id}-0`
            const time = post?.headers['x-tinycld-timestamp']
            const signature = createHmac('sha256', 'k1')
                .update(`v1\n${id}\n${time}\n\n${post?.raw}`)
                .digest('hex')
            expect(post?.headers).toMatchObject({
                'content-type': 'application/json',
                'user-agent': 'TinyCld/1.0',
                'x-tinycld-delivery': id,
                'x-tinycld-signature-256': `sha256=${signature}`,
            })
            // In seconds, and of now
            expect(Math.abs(Date.now() / 1000 - Number(time))).toBeLessThan(60)
            await remove(boss, 'core/rules', rule.id)
        })

        test('the secret is only in the signature, and there is none without a secret', async () => {
            const secret = 'a-long-secret-ü'
            expect(await run(member, webhookTo(hook.url, { secret }))).toEqual(OK)
            const signed = lastPost()
            expect(signed?.headers).toHaveProperty('x-tinycld-signature-256')
            expect(JSON.stringify(signed)).not.toContain('a-long-secret')
            expect(await run(await signIn(), webhookTo(hook.url))).toEqual(OK)
            const { headers = {} } = lastPost() ?? {}
            expect(headers).not.toHaveProperty('x-tinycld-signature-256')
            expect(headers['x-tinycld-delivery']).toMatch(/-0$/)
            expect(headers['x-tinycld-delivery']).not.toBe(signed?.headers['x-tinycld-delivery'])
            expect(headers['x-tinycld-timestamp']).toMatch(/^\d+$/)
        })

        test('a source of the same kind of server takes the post', async () => {
            const inbox = `${url}/api/core/webhooks/inbox`
            const title = 'for the inbox ü'
            const secret = 'the secret of the inbox'
            expect(await run(member, webhookTo(inbox, { secret }), { title })).toEqual(OK)
            const received = await untilPasses(async () => {
                const row = (await probe(boss, { op: 'get', key: 'inbox' })) as Row
                expect(row).not.toBeNull()
                return row
            })
            expect(received).toMatchObject({ event: '', id: expect.stringMatching(/-0$/) })
            expect(JSON.parse(String(received.body))).toMatchObject({ record: { title } })
            const refused = { status: 'error', message: 'The address answered with status 403.' }
            const wrong: Record<string, string>[] = [{ secret: 'another secret' }, {}]
            for (const params of wrong) {
                const result = await run(await signIn(), webhookTo(inbox, params))
                expect(result).toMatchObject(refused)
            }
        })

        test('has no value that the author of the rule may not see', async () => {
            await run(member, webhookTo(hook.url), { pin: '1234' })
            expect(lastPost()?.body).toMatchObject({ record: { title: 'a part' } })
            expect(lastPost()?.raw).not.toContain('1234')
            await run(boss, webhookTo(hook.url), { pin: '1234' }, { scope: 'org' })
            expect(lastPost()?.body).toMatchObject({ record: { title: 'a part', pin: '1234' } })
        })

        test('has the full text of a field that is too long for the plan', async () => {
            const title = `${'x'.repeat(400_000)} the end`
            expect(await run(member, webhookTo(hook.url), { title })).toEqual(OK)
            const { record } = lastPost()?.body as { record: Row }
            expect([String(record.title).length, record.title === title]).toEqual([400_008, true])
        })

        test('has only the rule when the run has no record', async () => {
            const { id, name } = await makeRule(member, webhookTo(hook.url), {
                trigger_ref: 'core:manual',
            })
            await member.connection.call('core.automationRun', { ruleId: id })
            expect(await resultsOf(member, id)).toEqual([OK])
            expect(lastPost()?.body).toEqual({ rule: { id, name } })
        })

        test('a value can be in the path, and it never changes the host', async () => {
            const action = webhookTo(`${hook.url}/{{title}}`)
            expect(await run(member, action, { title: '@evil.test/ü' })).toEqual(OK)
            expect(lastPost()?.path).toBe('/%40evil.test%2F%C3%BC')
        })

        test('a value cannot add a part to the path or the query', async () => {
            const action = webhookTo(`${hook.url}/a/{{title}}/b?name={{title}}&c=1#{{title}}`)
            expect(await run(member, action, { title: '../x?y=1&z#q %2F' })).toEqual(OK)
            const value = '..%2Fx%3Fy%3D1%26z%23q%20%252F'
            expect(lastPost()?.path).toBe(`/a/${value}/b?name=${value}&c=1`)
            // The body has the value as it is
            expect(lastPost()?.body).toMatchObject({ record: { title: '../x?y=1&z#q %2F' } })
        })

        test.each([
            ['/a/{{title}}/b', '..'],
            ['/a/{{title}}/b', '.'],
            ['/a/{{title}}', '..'],
            ['/a/{{title}}', '.'],
            ['/a/{{title}}?b=1', '..'],
            ['/a/.{{title}}/b', '.'],
            ['/a/%2e{{title}}/b', '.'],
            ['/a/{{title}}{{title}}/b', '.'],
            ['/a/%2E{{title}}/b', '.'],
            ['/a/%2E/{{title}}/b', '..'],
        ])('the path %s with the value %s is not sent', async (path, title) => {
            const before = hook.requests.length
            expect(await run(member, webhookTo(`${hook.url}${path}`), { title })).toEqual({
                ref: 'core:post-webhook',
                status: 'skipped',
                message: 'A value of the record changes the path of the web address.',
            })
            expect(hook.requests).toHaveLength(before)
        })

        test.each([
            ['/a/{{title}}/b', 'v1.2..3', '/a/v1.2..3/b'],
            ['/a/{{title}}/b', '...', '/a/.../b'],
            ['/a/x{{title}}/b', '..', '/a/x../b'],
            ['/a/{{title}}/b', '%2E%2e', '/a/%252E%252e/b'],
            ['/a?b=/{{title}}/c', '..', '/a?b=/../c'],
            // The dots of the rule itself
            ['/a/../{{title}}', 'b', '/b'],
            ['/a/%2E/{{title}}', 'b.c', '/a/b.c'],
            ['/a/%2e/{{title}}', 'b.c', '/a/b.c'],
            ['/a/%2E%2e/{{title}}', 'b.c', '/b.c'],
            ['/a/%25{{title}}', '.', '/a/%25.'],
        ])('the path %s with the value %s is %s', async (path, title, sent) => {
            expect(await run(member, webhookTo(`${hook.url}${path}`), { title })).toEqual(OK)
            expect(lastPost()?.path).toBe(sent)
        })

        test('a rule with a bad address is not saved', async () => {
            const refusal = {
                reason: 'invalid_url',
                message:
                    'Enter a web address that starts with https:// or http://. A placeholder can only be after the host.',
                field: 'actions.0.params.url',
            }
            for (const url of [
                'https://{{title}}/x',
                'https://x.test{{title}}',
                'https://ada:pw@x.test/',
                'ftp://x.test/',
            ]) {
                await expect(makeRule(member, webhookTo(url)), url).rejects.toMatchObject(refusal)
            }
        })

        // With the value `2e`, the first one would be `/a/%2e%2e/b`, which is `/b`
        test.each([
            '/a/%{{title}}%{{title}}/b',
            '/a/%2{{title}}%2{{title}}/b',
        ])('a rule whose value could complete an escape is not saved: %s', async path => {
            const saved = makeRule(member, webhookTo(`${hook.url}${path}`))
            await expect(saved).rejects.toMatchObject({
                reason: 'invalid_url',
                message: 'In a web address, write the sign % as %25.',
                field: 'actions.0.params.url',
            })
        })

        test('a rule with no address is not saved', async () => {
            await expect(makeRule(member, webhookTo(''))).rejects.toMatchObject({
                reason: 'param_required',
                field: 'actions.0.params.url',
            })
        })

        test.each([301, 302, 303, 307, 308])('nothing follows a redirect: %i', async status => {
            // The server may reach the first one, so only the action itself can stop it
            const target = await httpServer()
            for (const Location of [target.url, 'http://169.254.169.254/']) {
                const redirecting = await httpServer(response =>
                    response.writeHead(status, { Location }).end()
                )
                const result = await run(await signIn(), webhookTo(redirecting.url))
                // A refused second request would have the text of a failed network
                expect(result, Location).toEqual({
                    ref: 'core:post-webhook',
                    status: 'error',
                    message: `The address answered with status ${status}.`,
                })
                expect(redirecting.requests).toHaveLength(1)
            }
            expect(target.requests).toEqual([])
        })

        test('shows the status of a refusal, and never its text', async () => {
            const refusing = await httpServer(response =>
                response.writeHead(404).end('a private text')
            )
            expect(await run(member, webhookTo(refusing.url))).toEqual({
                ref: 'core:post-webhook',
                status: 'error',
                message: 'The address answered with status 404.',
            })
        })

        test('no connection and no answer have one text', async () => {
            const silent = await httpServer(() => {})
            const closed = createTcpServer()
            closed.listen(0, '127.0.0.1')
            await once(closed, 'listening')
            const { port } = closed.address() as AddressInfo
            closed.close()
            await once(closed, 'close')
            const noAnswer = { status: 'error', message: 'The address did not answer.' }
            for (const url of [
                `http://127.0.0.1:${port}/`,
                `https://127.0.0.1:${hook.port}/`,
                'http://name.invalid/',
                silent.url,
            ]) {
                expect(await run(await signIn(), webhookTo(url)), url).toMatchObject(noAnswer)
            }
            expect(silent.requests).toHaveLength(1)
        })

        test('does not post without the signature when the secret is lost', async () => {
            const before = hook.requests.length
            const { id } = await makeRule(member, webhookTo(hook.url, { secret: 'k1' }))
            await probe(boss, { op: 'forget', id })
            await fire(member, [part(member)])
            expect(await resultsOf(member, id)).toMatchObject([
                {
                    status: 'error',
                    message: 'The signing secret of this action is missing. Enter it again.',
                },
            ])
            expect(hook.requests).toHaveLength(before)
        })

        test('a rule has its limit for one hour', async () => {
            const target = await httpServer()
            const { id } = await makeRule(member, webhookTo(target.url))
            const free = await leaveFree(member, `webhook:rule:${id}`, POSTS.ofRule)
            await fire(
                member,
                Array.from({ length: free + 1 }, () => part(member))
            )
            const results = await resultsOf(member, id, free + 1)
            expect(results.filter(({ status }) => status !== 'ok')).toEqual([
                {
                    ref: 'core:post-webhook',
                    status: 'skipped',
                    message: POSTS.ofRule.reached,
                    limitReached: true,
                },
            ])
            expect(target.requests).toHaveLength(free)
        })

        test('all the rules of a person share a limit', async () => {
            const count = POSTS.ofPerson.count - 1
            await probe(boss, { op: 'fill', key: `budget:webhook:person:${member.id}`, count })
            const before = hook.requests.length
            expect(await run(member, webhookTo(hook.url))).toEqual(OK)
            expect(await run(member, webhookTo(hook.url))).toEqual({
                ref: 'core:post-webhook',
                status: 'skipped',
                message: POSTS.ofPerson.reached,
                limitReached: true,
            })
            expect(hook.requests).toHaveLength(before + 1)
        })
    })

    // A public form lets a visitor choose the values, and a visitor must not turn a rule off
    describe('a failure that a value of the record causes', () => {
        const ruleOf = async (client: Client, id: string) => {
            const found = (await rows(client, 'core/rules')).find(rule => rule.id === id)
            return { enabled: found?.enabled, failedRuns: found?.failed_runs ?? 0 }
        }

        /** Makes the rule, fires the parts in one write, and gives the results and the rule after them. */
        async function fired(action: Action, values: Row = {}, count = 1) {
            const { id } = await makeRule(member, action)
            await fire(
                member,
                Array.from({ length: count }, () => part(member, values))
            )
            const results = await resultsOf(member, id, count)
            const rule = await ruleOf(member, id)
            await remove(member, 'core/rules', id)
            return { results, ...rule }
        }

        async function deadAddress() {
            const closed = createTcpServer()
            closed.listen(0, '127.0.0.1')
            await once(closed, 'listening')
            const { port } = closed.address() as AddressInfo
            closed.close()
            await once(closed, 'close')
            return `http://127.0.0.1:${port}/`
        }

        test.each([
            ['an email', () => emailTo('{{title}}'), 'nobody'],
            ['a webhook', () => webhookTo(`${hook.url}/a/{{title}}`), '..'],
        ])('20 bad values leave %s rule on', async (_what, action, title) => {
            const { results, enabled, failedRuns } = await fired(action(), { title }, 20)
            expect(new Set(results.map(({ status }) => status))).toEqual(new Set(['skipped']))
            expect({ enabled, failedRuns }).toEqual({ enabled: true, failedRuns: 0 })
        })

        test.each([
            ['a wrong address of an email', async () => emailTo('nobody')],
            ['a placeholder of no field', async () => emailTo('{{titel}}')],
            ['a dead host', async () => webhookTo(await deadAddress())],
        ])('20 runs with %s turn the rule off', async (_what, action) => {
            const { results, enabled, failedRuns } = await fired(await action(), {}, 20)
            expect(new Set(results.map(({ status }) => status))).toEqual(new Set(['error']))
            expect({ enabled, failedRuns }).toEqual({ enabled: false, failedRuns: 20 })
        })

        test.each([
            [400, '/in', 0],
            [413, '/in', 0],
            [422, '/in', 0],
            [404, '/in/{{title}}', 0],
            [404, '/in', 1],
            // A value only in the query or the fragment does not excuse a receiver that is gone
            [404, '/in?name={{title}}', 1],
            [404, '/in#{{title}}', 1],
            [409, '/in/{{title}}', 0],
            [409, '/in?name={{title}}', 1],
            [410, '/in/{{title}}', 0],
            [410, '/in', 1],
            [302, '/in/{{title}}', 0],
            [302, '/in?name={{title}}', 1],
            [414, '/in/{{title}}', 0],
            [414, '/in?name={{title}}', 0],
            [414, '/in', 1],
            [431, '/in#{{title}}', 0],
            [431, '/in', 1],
            [401, '/in/{{title}}', 1],
            [403, '/in/{{title}}', 1],
            // Many receivers have an error of their own for a value that they do not expect
            [500, '/in', 0],
            [502, '/in/{{title}}', 1],
            [503, '/in/{{title}}', 1],
            [504, '/in/{{title}}', 1],
        ])('status %i of the address %s counts %i failures', async (status, path, count) => {
            const refusing = await httpServer(response => response.writeHead(status).end())
            const { results, failedRuns } = await fired(webhookTo(`${refusing.url}${path}`))
            // The action was tried, so the history has the error
            expect(results).toMatchObject([
                { status: 'error', message: `The address answered with status ${status}.` },
            ])
            expect(failedRuns).toBe(count)
        })

        const REFUSED = 'The mail server refused this email.'
        const NOT_SENT = 'The email was not sent, and it is not tried again.'
        const UNKNOWN =
            'The mail server did not confirm this email, so it is not known if it was sent.'
        const fixed = { subject: 'New', body: 'It is here.' }

        // The mail server refuses `refused@` and a text with `SPAMMY` for good, and `later@` for now
        test.each([
            ['a filled recipient, for good', '{{title}}@x.test', {}, 'refused', REFUSED, 0],
            ['a filled recipient, for now', '{{title}}@x.test', {}, 'later', NOT_SENT, 0],
            ['a filled body', 'a@x.test', { body: '{{title}}' }, 'SPAMMY', REFUSED, 0],
            ['a filled subject', 'refused@x.test', { subject: '{{title}}' }, 'x', REFUSED, 0],
            ['no filled param, for good', 'refused@x.test', {}, 'x', REFUSED, 1],
            ['no filled param, for now', 'later@x.test', {}, 'x', NOT_SENT, 1],
            // The server closes the connection after the whole mail
            [
                'a filled body, not confirmed',
                'a@x.test',
                { body: '{{title}}' },
                'LOSTY',
                UNKNOWN,
                0,
            ],
            ['no filled param, not confirmed', 'a@x.test', { body: 'LOSTY' }, 'x', UNKNOWN, 1],
        ])('a failed send with %s', async (_what, to, params, title, message, count) => {
            const action = emailTo(to, { ...fixed, ...params })
            const { results, failedRuns } = await fired(action, { title })
            expect(results).toMatchObject([{ status: 'error', message }])
            expect(failedRuns).toBe(count)
        })

        const setCount = (count: string): Action => ({
            uid: 'a',
            ref: 'widgets:set-count',
            params: { count },
        })
        const retitle = (title: string): Action => ({
            uid: 'a',
            ref: 'widgets:retitle',
            params: { title },
        })

        test.each([
            [setCount('{{title}}'), 'abc', 'The value of "Count" is no number.'],
            // No number of the type of the field, so the server refuses the row
            [setCount('{{title}}'), '1.5', 'The record does not accept these values.'],
            [retitle('{{title}}!'), 'a part', 'A title has no mark at its end.'],
        ])('a record action is skipped: %o with %s', async (action, title, message) => {
            const { results, failedRuns } = await fired(action, { title })
            expect(results).toEqual([{ ref: action.ref, status: 'skipped', message }])
            expect(failedRuns).toBe(0)
        })

        test.each([
            // A placeholder of no field, so no value of the record is in the text
            [setCount('{{titel}}abc'), 'The value of "Count" is no number.'],
            [setCount('1.5{{titel}}'), 'The record does not accept these values.'],
            [retitle('wrong!'), 'A title has no mark at its end.'],
        ])('a record action with the fault in the rule counts: %o', async (action, message) => {
            const { results, failedRuns } = await fired(action)
            expect(results).toEqual([{ ref: action.ref, status: 'error', message }])
            expect(failedRuns).toBe(1)
        })

        test('20 values that a rule of the collection refuses leave the rule on', async () => {
            const action = retitle('{{title}}ied')
            const { results, ...rule } = await fired(action, { title: 'den' }, 20)
            const message = 'The author of this rule may not do this with these values.'
            const expected = { ref: action.ref, status: 'error', message, ofValue: true }
            expect(results).toEqual(Array(20).fill(expected))
            expect(rule).toEqual({ enabled: true, failedRuns: 0 })
        })

        test('a refusal with no value of the record counts', async () => {
            const { results, failedRuns } = await fired(retitle('denied'), { title: 'den' })
            expect(results).toMatchObject([{ status: 'error' }])
            expect(failedRuns).toBe(1)
        })

        test('the link of a notification', async () => {
            const notify = (url: string): Action => ({
                uid: 'a',
                ref: 'core:notify',
                params: { title: 'Look', url },
            })
            const skipped = await fired(notify('/a/x/{{title}}'), { title: '..' })
            expect(skipped).toMatchObject({ results: [{ status: 'skipped' }], failedRuns: 0 })
        })
    })

    // Each place is the last one before the send at which a package can take time
    test.each([
        {
            what: 'an email',
            place: 'guard',
            role: 'member',
            scope: 'personal',
            budget: 'email',
            action: () => emailTo('late@x.test'),
            message: 'The author of this rule cannot use rules any more.',
        },
        {
            what: 'a webhook',
            place: 'label',
            role: 'admin',
            scope: 'org',
            budget: 'webhook',
            action: () => webhookTo(`${hook.url}/late/{{whole}}`),
            message:
                'The author of this rule is not an admin any more. An admin must save it again.',
        },
    ])('$what does not start after the delete of its owner, and takes no place in the hour', async ({
        place,
        role,
        scope,
        budget,
        action,
        message,
    }) => {
        const leaver = await signIn(role)
        const { id, actions } = await makeRule(leaver, action(), { scope })
        const [mails, posts] = [smtp.connections, hook.requests.length]
        await probe(boss, { op: 'delete', key: 'held' })
        await probe(boss, { op: 'set', key: 'hold', value: place })
        const row = part(leaver)
        await fire(leaver, [{ ...row, whole: row.id }])
        await untilPasses(async () =>
            expect(await probe(boss, { op: 'get', key: 'held' })).toBe(true)
        )
        leaver.connection.close()
        await probe(boss, { op: 'remove user', id: leaver.id })
        await probe(boss, { op: 'delete', key: 'hold' })
        const runs = await untilPasses(async () => {
            const found = (await probe(boss, { op: 'runs', id })) as Run[]
            expect(found).toMatchObject([{ finished_at: expect.any(Number) }])
            return found
        })
        expect(runs[0]?.results).toEqual([{ ref: actions[0]?.ref, status: 'error', message }])
        expect([smtp.connections, hook.requests.length]).toEqual([mails, posts])
        for (const key of [`rule:${id}`, `person:${leaver.id}`]) {
            expect(await probe(boss, { op: 'get', key: `budget:${budget}:${key}` }), key).toBeNull()
        }
        // The rule of a deleted person must not start for the parts of the next test
        if (scope === 'org') await remove(boss, 'core/rules', id)
    })

    /** A write past the server. */
    function writeDirectly(sql: string, ...values: string[]) {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'))
        try {
            database.exec('PRAGMA busy_timeout = 10000')
            database.prepare(sql).run(...values)
        } finally {
            database.close()
        }
    }

    /** The server takes 1 MiB in one write of a client. One read in a job gives 4 MiB at most. */
    const makeTooLarge = (id: string) =>
        writeDirectly(
            'UPDATE widgets_parts SET title = ? WHERE id = ?',
            'x'.repeat(5 * 1024 * 1024),
            id
        )

    test('a rule of a demo user sends no email and calls no address', async () => {
        const [mails, posts] = [smtp.connections, hook.requests.length]
        // Only a seed or a package makes a demo user, and this server has none
        writeDirectly('UPDATE users SET demo_package = ? WHERE id = ?', 'widgets', member.id)
        const [email, webhook] = [emailTo('ada@x.test'), { ...webhookTo(hook.url), uid: 'b' }]
        const { id } = await makeRule(member, email, { actions: [email, webhook] })
        await fire(member, [part(member)])
        const message = 'This is a demo, so nothing was sent.'
        expect(await resultsOf(member, id)).toEqual([
            { ref: email.ref, status: 'skipped', message },
            { ref: webhook.ref, status: 'skipped', message },
        ])
        expect([smtp.connections, hook.requests.length]).toEqual([mails, posts])
        for (const kind of ['email', 'webhook']) {
            const key = `budget:${kind}:person:${member.id}`
            expect(await probe(boss, { op: 'get', key }), key).toBeNull()
        }
    })

    test('a related record that is too large to read has no name, and the action goes on', async () => {
        const whole = part(member)
        await fire(member, [whole])
        makeTooLarge(whole.id)
        const action = emailTo('ada@x.test', { subject: 'Of [{{whole}}]' })
        expect(await run(member, action, { whole: whole.id })).toEqual({
            ref: 'core:send-email',
            status: 'ok',
        })
        expect(lastMail()?.data).toMatch(/^Subject: Of \[\]$/m)
    })

    test('a record that grows too large after the event is no failure of the rule', async () => {
        const first = emailTo('ada@x.test')
        const { id } = await makeRule(member, first, {
            actions: [first, { ...webhookTo(hook.url), uid: 'b' }, { ...first, uid: 'c' }],
        })
        await probe(boss, { op: 'delete', key: 'held' })
        await probe(boss, { op: 'set', key: 'hold', value: 'guard' })
        // The plan keeps the first 64 KiB of a text
        const row = part(member, { title: 'a'.repeat(70_000) })
        await fire(member, [row])
        await untilPasses(async () =>
            expect(await probe(boss, { op: 'get', key: 'held' })).toBe(true)
        )
        makeTooLarge(row.id)
        await probe(boss, { op: 'delete', key: 'hold' })
        expect(await resultsOf(member, id)).toEqual([
            { ref: 'core:send-email', status: 'ok' },
            { ref: 'core:post-webhook', status: 'ok' },
            {
                ref: 'core:send-email',
                status: 'error',
                message: 'The record is too large for this action.',
                ofValue: true,
            },
        ])
        const { record } = lastPost()?.body as { record: Row }
        expect(record.title).toBe(`${'a'.repeat(64 * 1024)}…`)
        await remove(member, 'core/rules', id)
    })

    const REMOVED = { status: 'skipped', message: 'The person of this email was removed.' }
    test.each([
        ['goes to a new person', '{{email}}', false, { status: 'ok' }],
        ['does not go to a new person who is removed before it', '{{email}}', true, REMOVED],
        ['still goes to another address then', 'boss@x.test', true, { status: 'ok' }],
    ])('an email about a new user %s', async (_what, to, isRemoved, result) => {
        // The hook for the member of this test can run after the rule is there, so the rule is only for this person
        const isNew = { field: 'name', op: 'equals', value: 'Newcomer' }
        const values = {
            scope: 'org',
            trigger_ref: 'core:user-added',
            conditions: { match: 'all', groups: [{ match: 'all', conditions: [isNew] }] },
        }
        const { id } = await makeRule(boss, emailTo(to, { subject: 'Welcome' }), values)
        const before = smtp.messages.length
        await probe(boss, { op: 'delete', key: 'held' })
        await probe(boss, { op: 'set', key: 'hold', value: 'person' })
        const person = await signIn('member', ['--name', 'Newcomer'])
        await untilPasses(async () =>
            expect(await probe(boss, { op: 'get', key: 'held' })).toBe(true)
        )
        if (isRemoved) {
            person.connection.close()
            await probe(boss, { op: 'remove user', id: person.id })
        }
        await probe(boss, { op: 'delete', key: 'hold' })
        await untilPasses(async () => {
            const runs = await runsOf(boss, id)
            // A rule that does not match also has a run
            const own = runs.filter(run => run.record_id === person.id)
            expect(own).toMatchObject([{ finished_at: expect.any(Number) }])
            expect(own[0]?.results).toEqual([{ ref: 'core:send-email', ...result }])
        })
        // Each mail with its text, so that a failure tells where a wrong one is from
        const sent = smtp.messages.slice(before)
        const welcome = {
            to: [to.replace('{{email}}', `${person.id.toLowerCase()}@example.test`)],
            data: expect.stringMatching(/^Subject: Welcome$/m),
        }
        expect(sent).toEqual(result.status === 'ok' ? [welcome] : [])
        await remove(boss, 'core/rules', id)
    })
})

describe('on a server with no open range and a small limit of mails', () => {
    let signIn: Awaited<ReturnType<typeof serve>>['signIn']
    let log: Awaited<ReturnType<typeof serve>>['log']
    let smtp: Awaited<ReturnType<typeof smtpServer>>

    beforeAll(async () => {
        smtp = await smtpServer()
        ;({ signIn, log } = await serve(mailTo(smtp, 1)))
    })

    describe('a webhook does not reach the private address', () => {
        let hook: Awaited<ReturnType<typeof httpServer>>
        let member: Client

        beforeAll(async () => {
            hook = await httpServer()
        })

        // All the hosts are more posts than one person can have in an hour with a lower limit
        beforeEach(async () => {
            member = await signIn()
        })

        // A network failure has the same text, so only the log shows that the server did not try
        const refusals = () =>
            log().filter(
                line => line.includes('automation.webhook') && line.includes('egress_refused')
            )

        test.each([
            '127.0.0.1',
            '127.0.0.2',
            // The only name here: the server looks it up
            'localhost',
            '2130706433',
            '0x7f.1',
            '0.0.0.0',
            '10.0.0.1',
            '172.16.0.1',
            '192.168.0.1',
            '100.64.0.1',
            '169.254.169.254',
            '[::1]',
            '[::]',
            '[fe80::1]',
            '[fd00::1]',
            // Each way to write an IPv4 address in an IPv6 one: mapped, compatible, NAT64, 6to4
            '[::ffff:127.0.0.1]',
            '[::127.0.0.1]',
            '[64:ff9b::127.0.0.1]',
            '[2002:7f00:1::]',
            '[::ffff:10.0.0.1]',
            '[::10.0.0.1]',
            '[64:ff9b::10.0.0.1]',
            '[2002:a00:1::]',
            '[::ffff:169.254.169.254]',
            '[::169.254.169.254]',
            '[64:ff9b::169.254.169.254]',
            '[2002:a9fe:a9fe::]',
        ])('%s', async host => {
            const [lines, requests] = [refusals().length, hook.requests.length]
            const result = await run(member, webhookTo(`http://${host}:${hook.port}/`))
            expect(hook.requests).toHaveLength(requests)
            expect(result).toEqual({
                ref: 'core:post-webhook',
                status: 'error',
                message: 'The address did not answer.',
            })
            await untilPasses(() => expect(refusals()).toHaveLength(lines + 1))
        })
    })

    test('a mail over the limit of the server is skipped, and takes no place of the rule', async () => {
        // Two members, because the limit of a rule or of a person can be 1
        for (const isSent of [true, false]) {
            const member = await signIn()
            const { id } = await makeRule(member, emailTo('ada@x.test'))
            await fire(member, [part(member)])
            const skipped = {
                status: 'skipped',
                message: 'The server sends too many emails now, so this one was not sent.',
                limitReached: true,
            }
            expect(await resultsOf(member, id)).toEqual([
                { ref: 'core:send-email', ...(isSent ? { status: 'ok' } : skipped) },
            ])
            expect(await endedOf(member, id, 1)).toEqual([
                { matched: true, failed: false, limitReached: !isSent },
            ])
            for (const key of [`rule:${id}`, `person:${member.id}`]) {
                const budget = await probe(member, { op: 'get', key: `budget:email:${key}` })
                expect(budget, key).toHaveLength(isSent ? 1 : 0)
            }
        }
        expect(smtp.messages).toHaveLength(1)
    })
})

test('a server that stops during a send does not send again', async () => {
    const smtp = await smtpServer({ isSilent: true })
    const hook = await httpServer(() => {})
    const data = dataDirectory()
    const start = () => serve({ ...LOOPBACK, ...mailTo(smtp) }, { data })
    let server = await start()
    let member = await server.signIn()
    const rules = [
        await makeRule(member, emailTo('ada@x.test')),
        await makeRule(member, webhookTo(hook.url)),
    ]
    await fire(member, [part(member)])
    // One rule runs after the other. Each action waits for an answer that never comes when its server stops
    for (const isSending of [() => smtp.connections, () => hook.requests.length]) {
        await untilPasses(() => expect(isSending()).toBe(1))
        await server.stop()
        server = await start()
        member = await server.connect(member.id)
    }
    for (const { id } of rules) {
        expect(await resultsOf(member, id)).toMatchObject([
            {
                status: 'error',
                message: 'The server stopped during this action. It was not repeated.',
            },
        ])
        // The result takes the place of the claim
        const [{ id: runId } = { id: '' }] = await runsOf(member, id)
        expect(await probe(member, { op: 'get', key: `sent:${runId}:0` })).toBeNull()
    }
    expect(smtp.connections).toBe(1)
    expect(hook.requests).toHaveLength(1)
})

test('a server that starts again still counts the emails of the last hour', async () => {
    const smtp = await smtpServer()
    const data = dataDirectory()
    const first = await serve(mailTo(smtp), { data })
    const ada = await first.signIn()
    const { id } = await makeRule(ada, emailTo('ada@x.test'))
    const fireMany = (client: Client, count: number) =>
        fire(
            client,
            Array.from({ length: count }, () => part(client))
        )
    const free = await leaveFree(ada, `email:rule:${id}`, EMAILS.ofRule)
    await fireMany(ada, 1)
    await resultsOf(ada, id)
    await first.stop()
    expect(smtp.messages).toHaveLength(1)

    const second = await serve(mailTo(smtp), { data })
    const adaAgain = await second.connect(ada.id)
    await fireMany(adaAgain, free)
    const results = await resultsOf(adaAgain, id, free + 1)
    expect(smtp.messages).toHaveLength(free)
    expect(results.filter(({ status }) => status !== 'ok')).toEqual([
        {
            ref: 'core:send-email',
            status: 'skipped',
            message: EMAILS.ofRule.reached,
            limitReached: true,
        },
    ])
})
