// `POST /api/<package>/reports/email`: a saved report's file as an attachment of one mail from the server's sender, in the
// name of the person who asks. The file is made as a download makes it, so it has only what this person may read now.
import { kv, log, mail, type RouteContext } from 'ferrobase:server'
import { auditEvent } from '@tinycld/core/server/audit'
import { isDemoUser } from '@tinycld/core/server/demo'
import { RouteRefused } from '@tinycld/core/server/internal/reports/answers'
import { readDefinition } from '@tinycld/core/server/internal/reports/definition'
import {
    EXPORT_MS,
    openFile,
    refusedExport,
} from '@tinycld/core/server/internal/reports/export-route'
import {
    type EmailBody,
    emailBodySchema,
    readStreamedBody,
} from '@tinycld/core/server/internal/reports/request'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { allowRequest } from '@tinycld/core/server/rate-limit'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { exportFormatEntry } from '@tinycld/core/shared/internal/reports/export-format'

const MOST_ADDRESSES = 10
const MOST_SUBJECT = 200
const MOST_SUBJECT_BYTES = 512
const MOST_MESSAGE = 5000
/** The largest file that a report mail has. The server's own limit of attachments can be lower. */
const MOST_BYTES = 10 * 1024 * 1024
const HOUR_MS = 60 * 60 * 1000
const MOST_SENDS = 20

const NOT_SET_UP = 'Email sending is not set up.'
const TOO_LARGE = 'The file is too large to email. Download it instead.'
const NOT_SENT = 'The email could not be sent.'

/** A refusal that is about one field of the form, which the client shows there. */
class FieldRefused extends Error {
    constructor(
        readonly field: 'to' | 'cc' | 'subject' | 'message',
        message: string
    ) {
        super(message)
    }
}

const address = z.email()

function addressesOf(field: 'to' | 'cc', given: readonly string[]): string[] {
    return given.map(text => {
        const read = address.safeParse(text.trim())
        if (!read.success) throw new FieldRefused(field, `${text} is not an email address.`)
        return read.data
    })
}

/** The message with its limits checked. One address gets the mail one time, also when the form names it two times. */
function messageOf(body: EmailBody) {
    if (body.to.length === 0) throw new FieldRefused('to', 'Enter at least one address.')
    if (body.to.length + body.cc.length > MOST_ADDRESSES) {
        throw new FieldRefused('to', `A report email goes to at most ${MOST_ADDRESSES} addresses.`)
    }
    const seen = new Set<string>()
    const isNew = (one: string) => {
        const key = one.toLowerCase()
        return !seen.has(key) && Boolean(seen.add(key))
    }
    const to = addressesOf('to', body.to).filter(isNew)
    const cc = addressesOf('cc', body.cc).filter(isNew)
    const subject = body.subject.trim()
    if (subject === '') throw new FieldRefused('subject', 'Enter a subject.')
    if ([...subject].length > MOST_SUBJECT) {
        throw new FieldRefused('subject', `The subject is longer than ${MOST_SUBJECT} characters.`)
    }
    if (bytesIn(subject) > MOST_SUBJECT_BYTES) {
        throw new FieldRefused('subject', 'The subject is too long for an email. Make it shorter.')
    }
    if (/[\r\n]/.test(subject)) {
        throw new FieldRefused('subject', 'The subject cannot hold a line break.')
    }
    if ([...body.message].length > MOST_MESSAGE) {
        throw new FieldRefused('message', 'The message is longer than 5,000 characters.')
    }
    return { to, cc, subject, message: body.message }
}

/** The most bytes of an attachment on this server, or a refusal when it sends no mail. */
async function mostBytes() {
    try {
        const { maxAttachmentBytes } = await mail.limits()
        return Math.min(MOST_BYTES, maxAttachmentBytes)
    } catch (error) {
        if (codeOf(error) !== 'unavailable_here') throw error
        throw new RouteRefused(400, 'mail_not_set_up', NOT_SET_UP)
    }
}

const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

const tooLarge = () => new RouteRefused(422, 'too_large', TOO_LARGE)

/** All bytes of the file, when they are at most `most`. */
async function bytesOf(first: Uint8Array, rest: AsyncIterable<Uint8Array>, most: number) {
    const parts = [first]
    let size = first.length
    for await (const part of rest) {
        size += part.length
        // The end of the loop ends the file and its read
        if (size > most) break
        parts.push(part)
    }
    if (size > most) throw tooLarge()
    const bytes = new Uint8Array(size)
    let at = 0
    // Each part goes when it is copied: the call has little memory
    for (let part = parts.shift(); part; part = parts.shift()) {
        bytes.set(part, at)
        at += part.length
    }
    return bytes
}

// A mail refuses these in the name of a file and in the name of a sender
const NOT_IN_A_NAME = /["<>/\\\p{Cc}\p{Cf}\u2028\u2029\u115F\u1160\u2800\u3164]|\u034F/gu
// Removed with no space: one changes only the look of the character before it
const VARIATION = /\p{Variation_Selector}/gu
const nameOf = (text: string) =>
    text.replace(VARIATION, '').replace(NOT_IN_A_NAME, ' ').replace(/\s+/g, ' ').trim()

const bytesIn = (text: string) => new TextEncoder().encode(text).length

/** The start of the text, in whole characters, that has at most `most` bytes. */
function startOf(text: string, most: number): string {
    let start = ''
    let size = 0
    for (const char of text) {
        size += bytesIn(char)
        if (size > most) break
        start += char
    }
    return start.trim()
}

// The mail's limits of bytes, which a title or a name in some scripts passes with few characters
const MOST_SENDER_BYTES = 128
const MOST_FILE_NAME_BYTES = 255
const VIA = ' via TinyCld'

const fromNameOf = (sender: string) => `${startOf(sender, MOST_SENDER_BYTES - VIA.length)}${VIA}`

function attachmentNameOf(fileName: string): string {
    const name = nameOf(fileName)
    const dot = name.lastIndexOf('.')
    const extension = name.slice(dot)
    return startOf(name.slice(0, dot), MOST_FILE_NAME_BYTES - bytesIn(extension)) + extension
}

function refusedSend(error: unknown): unknown {
    const code = codeOf(error)
    if (code === 'attachment_too_large' || code === 'limit_exceeded') return tooLarge()
    if (code === 'rate_limited') {
        const text = 'The server sends too many emails now. Try again later.'
        return new RouteRefused(429, 'rate_limited', text)
    }
    if (code === 'mail_failed') {
        const text =
            'The mail server did not confirm this email, so it is not known if it was sent.'
        return new RouteRefused(502, code, text)
    }
    return new RouteRefused(502, 'not_sent', NOT_SENT)
}

/** The file as it is now for this person, within the memory and the time of the call. */
async function fileOf(request: Request, ctx: RouteContext, body: EmailBody, most: number) {
    const { to, cc, subject, message, ...exported } = body
    const end = new AbortController()
    const signal = AbortSignal.any([request.signal, end.signal])
    try {
        return await withinTime(EXPORT_MS, async () => {
            const definition = await readDefinition(request, ctx, exported)
            const file = await openFile(exported, definition, ctx, signal)
            try {
                const bytes = await bytesOf(file.first, file.rest, most)
                const { name, count } = file
                return { bytes, name, count, label: definition.logLabel ?? undefined }
            } finally {
                await file.rest.return(undefined)
            }
        })
    } catch (error) {
        end.abort()
        const refused = refusedExport(error, exported.format, request.signal.aborted)
        // A download can say to narrow the period; for a mail, each "too large" is one
        const isLarge = refused instanceof RouteRefused && refused.code === 'too_large'
        throw isLarge ? tooLarge() : refused
    }
}

async function send(request: Request, ctx: RouteContext): Promise<Response> {
    // A token of a program cannot send mail in the name of a person
    if (ctx.session.kind !== 'user') {
        throw new RouteRefused(403, 'session_required', 'Sign in to the app to email a report.')
    }
    const body = await readStreamedBody(request, emailBodySchema)
    const most = await mostBytes()
    const { to, cc, subject, message } = messageOf(body)
    const userId = ctx.user.id
    if (await isDemoUser(ctx.admin.db, userId)) {
        throw new RouteRefused(403, 'demo_user', 'A demo user cannot send email.')
    }
    // After the checks of the form, so a refused form does not count
    const rule = { name: 'reports.email', limit: MOST_SENDS, windowMs: HOUR_MS }
    if (!(await allowRequest({ db: ctx.admin.db, kv }, rule, userId))) {
        const text = `You have sent ${MOST_SENDS} report emails in the last hour. Try again later.`
        throw new RouteRefused(429, 'rate_limited', text)
    }
    const file = await fileOf(request, ctx, body, most)
    // Full authority: the route reads only the name and the address of the caller
    const user = await ctx.admin.db.get('users', userId, { fields: ['name', 'email'] })
    const email = user?.email ?? undefined
    const sender = nameOf(user?.name ?? '') || nameOf(email?.split('@')[0] ?? '')
    const { mimeType } = exportFormatEntry(body.format)
    const all = [...to, ...cc]
    const sent = { format: body.format, rows: file.count }
    // The mail can be out, so a missing entry is logged and not answered
    const record = async (metadata: object) => {
        try {
            await auditEvent(ctx.admin.db, {
                key: null,
                verb: 'report.email',
                resourceType: 'core/reports',
                resourceId: body.reportId,
                label: file.label,
                actor: userId,
                via: null,
                metadata: { ...sent, ...metadata },
            })
        } catch (error) {
            log.error('reports.email', 'no audit entry for a sent report', {
                reportId: body.reportId,
                error: String(error),
            })
        }
    }
    let refused: readonly string[]
    try {
        const answer = await mail.send({
            to,
            ...(cc.length > 0 && { cc }),
            ...(email && { replyTo: email }),
            fromName: fromNameOf(sender),
            subject,
            text: message,
            attachments: [{ name: attachmentNameOf(file.name), type: mimeType, bytes: file.bytes }],
            // A person wrote it and sends it
            autoSubmitted: 'no',
        })
        refused = answer.refused
    } catch (error) {
        log.error('reports.email', 'a report email was not sent', {
            reportId: body.reportId,
            code: String(codeOf(error)),
        })
        // The connection closed after the whole mail went out, so each address can have the file
        if (codeOf(error) === 'mail_failed') await record({ recipients: all, unconfirmed: true })
        throw refusedSend(error)
    }
    const recipients = all.filter(one => !refused.includes(one))
    await record({ recipients, ...(refused.length > 0 && { refused }) })
    return Response.json({ sent: true, recipients: recipients.length, refused })
}

export async function emailRoute(request: Request, ctx: RouteContext): Promise<Response> {
    try {
        return await send(request, ctx)
    } catch (error) {
        if (!(error instanceof FieldRefused)) throw error
        const { field, message } = error
        return Response.json(
            { error: { code: 'invalid_request', message, field } },
            { status: 400 }
        )
    }
}
