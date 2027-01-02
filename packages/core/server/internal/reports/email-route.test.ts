// The email route on a real server, which captures the mails. The attachment is the file of a download, so
// `export-route.test.ts` has the checks of its rows; here are those of the message, and of who gets what.
import { createHash } from 'node:crypto'
import type { SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
    apiTokens,
    ORDERS,
    plainOrders,
    type RouteWorld,
    startRouteWorld,
} from './testing/route-world'

const MOST_SENDS = 12
/** The largest attachment of this server: the file of the report of all orders is longer. */
const MOST_BYTES = 120
const DEMO = 'Demo visitor'

let world: RouteWorld

beforeAll(async () => {
    world = await startRouteWorld({
        'reports/email-route.ts': [
            ['MOST_SENDS = 20', `MOST_SENDS = ${MOST_SENDS}`],
            ['MOST_BYTES = 10 * 1024 * 1024', `MOST_BYTES = ${MOST_BYTES}`],
            // The captured mail refuses no address and never fails, so here a subject and an address stand for it
            [
                'refused = answer.refused',
                `if (subject === 'Unconfirmed') throw Object.assign(new Error('x'), { code: 'mail_failed' })
        refused = [...answer.refused, ...to.filter(one => one.startsWith('refused'))]`,
            ],
        ],
        // No client can set the mark of a demo user, so here a name stands for it
        '../demo/index.ts': [
            ["fields: ['demo_package'] })", "fields: ['demo_package', 'name'] as never })"],
            [
                'return user.demo_package !== null',
                `return user.demo_package !== null || (user as { name?: string }).name === '${DEMO}'`,
            ],
        ],
    })
})

afterAll(async () => {
    await world?.stop()
})

type Who = Pick<SignedInClient, 'fetch'>

const bodyOf = (reportId: string, rest: object = {}) => ({
    reportId,
    format: 'csv',
    options: { today: '2026-12-25' },
    hour12: false,
    to: ['one@example.org'],
    cc: [],
    subject: 'Orders',
    message: 'Here they are.',
    ...rest,
})

async function send(who: Who, body: unknown) {
    const answer = await who.fetch('/api/widgets/reports/email', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
    })
    const text = await answer.text()
    return { status: answer.status, text, body: JSON.parse(text) }
}

const mails = () => world.server.mail({ kind: 'app' })

async function newMails(run: () => Promise<unknown>) {
    const before = (await mails()).length
    await run()
    return (await mails()).slice(before)
}

const canSend = async ({ fetch }: Who) =>
    (await (await fetch('/api/core/reports/email-status')).json()) as unknown

async function emailOf(id: string) {
    const { rows } = await world.probe({
        op: 'find',
        collection: 'users',
        where: { id: { _eq: id } },
    })
    const [user] = rows as { email: string }[]
    return user?.email
}

const smallReport = () => world.addReport(world.member, ORDERS)

describe('a report email', () => {
    test('goes to each address one time, with the file that the sender gets', async () => {
        const { member } = world
        const reportId = await smallReport()
        const file = await member.fetch('/api/widgets/reports/export', {
            method: 'POST',
            body: JSON.stringify({
                reportId,
                format: 'csv',
                options: { today: '2026-12-25' },
                hour12: false,
            }),
            headers: { 'content-type': 'application/json' },
        })
        const bytes = new Uint8Array(await file.arrayBuffer())
        const [mail, ...others] = await newMails(async () => {
            const answer = await send(
                member,
                bodyOf(reportId, {
                    to: ['one@example.org', ' two@example.org '],
                    cc: ['ONE@example.org', 'three@example.org'],
                })
            )
            expect(answer.body, answer.text).toEqual({ sent: true, recipients: 3, refused: [] })
        })
        expect(others).toEqual([])
        expect(mail?.recipients?.to.map(one => one.address)).toEqual([
            'one@example.org',
            'two@example.org',
        ])
        expect(mail?.recipients?.cc?.map(one => one.address)).toEqual(['three@example.org'])
        expect(mail).toMatchObject({
            subject: 'Orders',
            text: 'Here they are.',
            replyTo: await emailOf(member.id),
            fromName: expect.stringMatching(/ via TinyCld$/),
            headers: { 'Auto-Submitted': 'no' },
        })
        expect(mail?.attachments).toEqual([
            {
                name: expect.stringMatching(/\.csv$/),
                type: 'text/csv',
                bytes: bytes.length,
                sha256: createHash('sha256').update(bytes).digest('hex'),
            },
        ])
    })

    test.each([
        ['to', { to: [] }, 'Enter at least one address.'],
        ['to', { to: ['nobody'] }, 'nobody is not an email address.'],
        ['cc', { cc: ['a@b.org, c@d.org'] }, 'a@b.org, c@d.org is not an email address.'],
        [
            'to',
            { to: Array.from({ length: 11 }, (_, i) => `n${i}@example.org`) },
            'A report email goes to at most 10 addresses.',
        ],
        ['subject', { subject: '  ' }, 'Enter a subject.'],
        ['subject', { subject: 'x'.repeat(201) }, 'The subject is longer than 200 characters.'],
        ['subject', { subject: 'a\nBcc: x@example.org' }, 'The subject cannot hold a line break.'],
        ['message', { message: 'x'.repeat(5001) }, 'The message is longer than 5,000 characters.'],
    ])('refuses a wrong %s, and sends nothing', async (field, change, message) => {
        const reportId = await smallReport()
        const sent = await newMails(async () => {
            const answer = await send(world.member, bodyOf(reportId, change))
            expect(answer.status, answer.text).toBe(400)
            expect(answer.body.error).toEqual({ code: 'invalid_request', field, message })
        })
        expect(sent).toEqual([])
    })

    test('of a report that the sender cannot view has the refusal of a download', async () => {
        const reportId = await world.addReport(world.admin, ORDERS)
        const sent = await newMails(async () => {
            const answer = await send(world.member, bodyOf(reportId))
            expect(answer.status, answer.text).toBe(403)
            expect(answer.body.error.message).toBe('You cannot view this report.')
        })
        expect(sent).toEqual([])
    })

    test('is not for a token of a program', async () => {
        const reportId = await smallReport()
        const token = await (await apiTokens(world.server))(['read', 'write'])
        const answer = await send(token, bodyOf(reportId))
        expect(answer.status, answer.text).toBe(403)
    })

    test('is refused when the file is too large, with no advice to download less', async () => {
        const reportId = await world.addReport(world.admin, plainOrders())
        const sent = await newMails(async () => {
            const answer = await send(world.admin, bodyOf(reportId, { format: 'xlsx' }))
            expect(answer.status, answer.text).toBe(422)
            expect(answer.body.error.message).toBe(
                'The file is too large to email. Download it instead.'
            )
        })
        expect(sent).toEqual([])
    })

    test('has one entry in the audit log, with its recipients', async () => {
        const reportId = await smallReport()
        await send(world.member, bodyOf(reportId, { cc: ['two@example.org'] }))
        const { rows } = await world.probe({
            op: 'find',
            collection: 'core/audit_logs',
            where: { resource_id: { _eq: reportId }, verb: { _eq: 'report.email' } },
        })
        expect(rows).toMatchObject([
            {
                actor: world.member.id,
                metadata: {
                    format: 'csv',
                    recipients: ['one@example.org', 'two@example.org'],
                },
            },
        ])
    })

    const auditOf = async (reportId: string) => {
        const { rows } = await world.probe({
            op: 'find',
            collection: 'core/audit_logs',
            where: { resource_id: { _eq: reportId }, verb: { _eq: 'report.email' } },
        })
        return (rows as { metadata: object }[]).map(row => row.metadata)
    }

    test('names an address that the mail server refused, and not as a recipient', async () => {
        const reportId = await smallReport()
        const to = ['one@example.org', 'refused@example.org']
        const answer = await send(world.member, bodyOf(reportId, { to }))
        expect(answer.body, answer.text).toEqual({
            sent: true,
            recipients: 1,
            refused: ['refused@example.org'],
        })
        expect(await auditOf(reportId)).toMatchObject([
            { recipients: ['one@example.org'], refused: ['refused@example.org'] },
        ])
    })

    test('has an entry in the audit log when it is not known if it was sent', async () => {
        const reportId = await smallReport()
        const answer = await send(world.member, bodyOf(reportId, { subject: 'Unconfirmed' }))
        expect(answer.status, answer.text).toBe(502)
        expect(answer.body.error.code).toBe('mail_failed')
        expect(await auditOf(reportId)).toMatchObject([
            { recipients: ['one@example.org'], unconfirmed: true },
        ])
    })

    test('is sent with names that are long in bytes, which the mail cuts', async () => {
        const { member, probe, addReport } = world
        const reportId = await addReport(member, ORDERS, { title: '帳'.repeat(80) })
        await probe({
            op: 'update',
            collection: 'users',
            id: member.id,
            values: { name: `☀️${'名'.repeat(60)}` },
        })
        const [mail] = await newMails(async () => {
            const answer = await send(member, bodyOf(reportId))
            expect(answer.status, answer.text).toBe(200)
        })
        expect(mail?.fromName).toBe(`☀${'名'.repeat(37)} via TinyCld`)
        const name = mail?.attachments?.[0]?.name ?? ''
        expect(name).toMatch(/^帳+[-0-9a-z]*\.csv$/)
        expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255)
    })

    test('refuses a subject of more bytes than a mail takes', async () => {
        const reportId = await smallReport()
        const answer = await send(world.member, bodyOf(reportId, { subject: '帳'.repeat(171) }))
        expect(answer.status, answer.text).toBe(400)
        expect(answer.body.error.field).toBe('subject')
    })

    test('has a limit for each person in an hour, which a refused form does not use', async () => {
        const { guest, addReport } = world
        const reportId = await addReport(guest, ORDERS)
        await send(guest, bodyOf(reportId, { subject: '' }))
        for (let i = 0; i < MOST_SENDS; i++) {
            expect((await send(guest, bodyOf(reportId))).status).toBe(200)
        }
        const sent = await newMails(async () => {
            const answer = await send(guest, bodyOf(reportId))
            expect(answer.status, answer.text).toBe(429)
            expect(answer.body.error.message).toBe(
                `You have sent ${MOST_SENDS} report emails in the last hour. Try again later.`
            )
        })
        expect(sent).toEqual([])
    })

    test('is not for a demo user, who gets no entry of the menu', async () => {
        const { owner, addReport, probe } = world
        const reportId = await addReport(owner, ORDERS)
        expect(await canSend(owner)).toEqual({ canSend: true })
        await probe({ op: 'update', collection: 'users', id: owner.id, values: { name: DEMO } })
        expect(await canSend(owner)).toEqual({ canSend: false })
        const sent = await newMails(async () => {
            const answer = await send(owner, bodyOf(reportId))
            expect(answer.status, answer.text).toBe(403)
        })
        expect(sent).toEqual([])
    })
})
