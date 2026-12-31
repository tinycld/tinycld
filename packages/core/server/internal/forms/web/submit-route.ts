// The submit of a web form by a visitor. The order of its checks is a contract: a submission that is stored already
// gives ok before each limit and each proof, so that a page whose answer was lost can send again.
import { type AggregateDb, kv, type RouteContext, routes } from 'ferrobase:server'
import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import {
    HOUR_MS,
    NETWORK_READS,
    NETWORK_SUBMIT_MS,
    NETWORK_SUBMITS,
    NETWORK_TRIES,
    SUBMITS,
    TRIES,
} from '@tinycld/core/server/internal/forms/web/limits'
import { checkProof } from '@tinycld/core/server/internal/forms/web/pow'
import type { LivePublication } from '@tinycld/core/server/internal/forms/web/publications'
import {
    allowNetwork,
    foreignOrigin,
    formChanged,
    invalidProof,
    invalidStamp,
    isSameOrigin,
    linkedForm,
    refusal,
    tooFast,
    tooMany,
    unavailable,
} from '@tinycld/core/server/internal/forms/web/requests'
import { checkStamp } from '@tinycld/core/server/internal/forms/web/stamp'
import { readTicket, type Ticket } from '@tinycld/core/server/internal/forms/web/ticket'
import { hasRows } from '@tinycld/core/server/internal/has-rows'
import { allowRequest } from '@tinycld/core/server/rate-limit'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { ANSWERS_BYTES } from '@tinycld/core/shared/internal/lib/web-forms/answers-column'
import { filesTooLargeText, MB } from '@tinycld/core/shared/internal/lib/web-forms/file-limits'
import { POW_LIFE_MS, TICKET_LIFE_MS } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import {
    ANSWERS_TOO_LONG_TEXT,
    isTooLargeToRead,
    longestAnswer,
    MAX_ANSWERS_BYTES,
    MAX_FILES,
    type Submission,
    submissionSchema,
} from '@tinycld/core/shared/internal/lib/web-forms/submission'
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'

const MAX_USER_AGENT = 300
const CHOOSE_AGAIN = 'Choose the file again.'

// Half of a surrogate pair is no character, and the database takes none. The `u` flag keeps a whole pair out of it
const HALF_A_PAIR = /\p{Surrogate}/u

const accepted = () => Response.json({ ok: true })
const unreadable = () => refusal(400, 'unreadable_submission', 'The submission could not be read')

/** The body of a visitor in its shape, or null. */
async function submissionOf(request: Request): Promise<Submission | null> {
    const text = await request.text()
    if (isTooLargeToRead(text)) return null
    let body: unknown
    let isWhole = true
    try {
        body = JSON.parse(text, (key, value) => {
            if (HALF_A_PAIR.test(key)) isWhole = false
            if (typeof value === 'string' && HALF_A_PAIR.test(value)) isWhole = false
            return value
        })
    } catch (error) {
        if (error instanceof SyntaxError) return null
        throw error
    }
    return isWhole ? (submissionSchema.safeParse(body).data ?? null) : null
}

const isStored = (db: AggregateDb, publication: string, clientId: string) =>
    hasRows(db, 'core/form_submissions', {
        publication: { _eq: publication },
        client_id: { _eq: clientId },
    })

/** An input that the visitor did not touch can send such a value. */
const isNoAnswer = (value: unknown) =>
    value === null ||
    value === '' ||
    value === false ||
    (Array.isArray(value) && value.length === 0)

/**
 * True when the visitor sends an answer or a file for a field that the form does not have: an owner removed it while the
 * page was open. To drop it would tell the visitor that it was sent.
 */
function hasLostAnswer(definition: FormDefinition, { answers, files }: Submission) {
    const keys = new Set<string>(definition.fields.map(f => f.key))
    const isLost = ([key, value]: [string, unknown]) => !keys.has(key) && !isNoAnswer(value)
    return Object.entries(answers).some(isLost) || Object.entries(files).some(isLost)
}

/**
 * The answers of the fields of the form, and nothing else of what the visitor sends: a file comes only with a ticket.
 */
function ownAnswers(definition: FormDefinition, answers: Record<string, unknown>) {
    return Object.fromEntries(
        definition.fields
            .filter(f => f.kind !== 'file' && f.kind !== 'builtin' && Object.hasOwn(answers, f.key))
            .map(f => [f.key, answers[f.key]])
    )
}

/** The problem of too many files, at the field with which they pass the limit, or null. It reads no ticket. */
function tooManyFiles(definition: FormDefinition, files: Submission['files']) {
    let count = 0
    for (const [key, texts] of Object.entries(files)) {
        const field = definition.fields.find(f => f.key === key)
        if (field?.kind !== 'file') continue
        count += texts.length
        if (count > MAX_FILES) {
            return { [`answers.${key}`]: `${field.label} takes at most ${MAX_FILES} files` }
        }
    }
    return null
}

/** The tickets of one field as its files, or the text of what is wrong with them. */
async function ticketsOfField(
    field: FormField | undefined,
    texts: string[],
    publication: string,
    client: string
): Promise<Ticket[] | string> {
    if (field?.kind !== 'file') return 'Not a file field'
    if (texts.length > 1 && !field.multiple) return `${field.label} takes one file`
    if (new Set(texts).size < texts.length) return CHOOSE_AGAIN
    const tickets: Ticket[] = []
    for (const text of texts) {
        const ticket = await readTicket(text, publication, client)
        if (ticket?.field !== field.key) return CHOOSE_AGAIN
        tickets.push(ticket)
    }
    return tickets
}

/**
 * The files of the submission, the values of their fields, and the problems. The row of a file has the id of the file,
 * so that the answers can name it before the check of the record.
 */
async function filesOf({ publication, definition }: LivePublication, body: Submission) {
    const tickets: Ticket[] = []
    const values: Record<string, string | string[]> = {}
    const errors: Record<string, string> = {}
    for (const [key, texts] of Object.entries(body.files)) {
        if (texts.length === 0) continue
        const field = definition.fields.find(f => f.key === key)
        const found = await ticketsOfField(field, texts, publication.id, body.clientId)
        if (typeof found === 'string') {
            errors[`answers.${key}`] = found
            continue
        }
        const ids = found.map(ticket => ticket.file)
        values[key] = field?.kind === 'file' && field.multiple ? ids : ids[0]
        tickets.push(...found)
    }
    const total = tickets.reduce((sum, ticket) => sum + ticket.size, 0)
    if (total > publication.max_upload_mb * MB) {
        for (const key of Object.keys(values)) {
            errors[`answers.${key}`] = filesTooLargeText(publication.max_upload_mb)
        }
    }
    return { tickets, values, errors }
}

const networkFull = () =>
    tooMany(NETWORK_SUBMIT_MS, 'Too many submissions from your network. Try again in 10 minutes.')

const formFull = () =>
    tooMany(HOUR_MS, 'This form has received too many submissions. Try again in an hour.')

/**
 * The refusal of answers that the column does not take, or null. The check of the record adds the computed cells of a
 * table, so what is stored can be much more than what the visitor sent.
 */
function storedTooLarge(answers: Record<string, unknown>) {
    if (new Blob([JSON.stringify(answers)]).size <= ANSWERS_BYTES) return null
    const longest = longestAnswer(answers)
    const at = longest === undefined ? 'answers' : `answers.${longest}`
    return refusal(400, 'answers_too_large', ANSWERS_TOO_LONG_TEXT, { [at]: ANSWERS_TOO_LONG_TEXT })
}

const isStorageFull = (error: unknown) =>
    error instanceof Error && 'reason' in error && error.reason === 'storage_full'

// The text of the limit itself names the use of the organization, which no visitor must read
const storageFull = () =>
    refusal(
        507,
        'storage_full',
        'This form cannot take files now. Send it without the files, or try again later.'
    )

/** A refusal inside the transaction, which must end with no write. */
class Refused {
    constructor(readonly response: Response) {}
}

interface Stored {
    live: LivePublication
    body: Submission
    answers: Record<string, unknown>
    tickets: Ticket[]
    proofKey: string | null
    userAgent: string
}

/**
 * Keeps the proof and the tickets as used and creates the rows, all or nothing: a failure frees the proof and the
 * tickets. A visitor has no session and no rule lets a client write an answer, so this has full authority; the token of
 * the link, the checks before and the tickets protect the data.
 */
function save(ctx: RouteContext<true>, stored: Stored) {
    const { live, body, answers, tickets, proofKey, userAgent } = stored
    const { publication, form } = live
    return ctx.admin.db.transaction(async tx => {
        // Another request of the same page can have stored it since the look-up
        if (await isStored(tx, publication.id, body.clientId)) return
        // In the transaction, so that a refusal below takes the counts back, and requests at one time cannot pass them.
        // The network first, so that the limit of the form counts only what it let through
        if (!(await allowNetwork(ctx, NETWORK_SUBMITS, publication.id))) {
            throw new Refused(networkFull())
        }
        if (!(await allowRequest({ db: ctx.admin.db, kv }, SUBMITS, publication.id))) {
            throw new Refused(formFull())
        }
        const once = { ttl: POW_LIFE_MS, ifAbsent: true }
        if (proofKey !== null && !(await kv.set(`forms.pow:${proofKey}`, 1, once))) {
            throw new Refused(invalidProof())
        }
        for (const { file, field } of tickets) {
            const oneTime = { ttl: TICKET_LIFE_MS, ifAbsent: true }
            if (!(await kv.set(`forms.ticket:${file}`, 1, oneTime))) {
                const errors = { [`answers.${field}`]: CHOOSE_AGAIN }
                throw new Refused(refusal(400, 'invalid_submission', 'The form has errors', errors))
            }
        }
        const submission = await tx.create('core/form_submissions', {
            form: form.id,
            publication: publication.id,
            answers,
            client_id: body.clientId,
            user_agent: userAgent,
            created: Date.now(),
        })
        for (const { file, field, size, name } of tickets) {
            await tx.create('core/form_submission_files', {
                id: file,
                submission: submission.id,
                field,
                file,
                size,
                name,
            })
        }
    })
}

async function submit(request: Request, ctx: RouteContext<true>, live: LivePublication) {
    const { publication, form, definition } = live
    // Before the body: to read and to parse it costs far more than each check that follows
    if (!(await allowNetwork(ctx, NETWORK_READS, publication.id))) return networkFull()
    const body = await submissionOf(request)
    if (body === null) return unreadable()
    if (new Blob([JSON.stringify(body.answers)]).size > MAX_ANSWERS_BYTES) {
        const text = ANSWERS_TOO_LONG_TEXT
        return refusal(400, 'answers_too_large', text, { answers: text })
    }
    // The trap: a program that fills each field learns nothing from the answer
    if (body.website !== '') return accepted()
    const stamp = await checkStamp(body.stamp, publication.id)
    if (stamp === 'too_fast') return tooFast()
    if (stamp === 'invalid') return invalidStamp()
    // Full authority here and for the count below: a visitor has no session, so no rule gives the answers or the counts
    if (await isStored(ctx.admin.db, publication.id, body.clientId)) return accepted()
    // Before the checks, which cost the most. The limits of the stored submissions are in the write. The network first, so
    // that a refused network takes nothing of the tries of the form
    if (!(await allowNetwork(ctx, NETWORK_TRIES, publication.id))) return networkFull()
    if (!(await allowRequest({ db: ctx.admin.db, kv }, TRIES, publication.id))) return formFull()

    if (hasLostAnswer(definition, body)) return formChanged()
    const excess = tooManyFiles(definition, body.files)
    if (excess !== null) return refusal(400, 'invalid_submission', 'The form has errors', excess)

    const host = formHost(WEB_FORM_HOST_KEY)
    if (host === undefined) throw new Error(`${WEB_FORM_HOST_KEY} is not provided`)
    const attached = await filesOf(live, body)
    const checked = await checkHostRecord({
        host,
        definition,
        // Only keys of the form are in the record, so no other form says what a key is
        siblings: async () => [],
        record: {
            form: form.id,
            publication: publication.id,
            answers: { ...ownAnswers(definition, body.answers), ...attached.values },
        },
        old: null,
        client: { oldForm: null },
    })
    // The problem of a ticket says more than "is required"
    const errors = { ...checked.errors, ...attached.errors }
    if (Object.keys(errors).length > 0) {
        return refusal(400, 'invalid_submission', 'The form has errors', errors)
    }
    const answers = checked.record[host.fieldsColumn] as Record<string, unknown>
    const tooLarge = storedTooLarge(answers)
    if (tooLarge !== null) return tooLarge
    let proofKey: string | null = null
    if (publication.require_pow) {
        proofKey = body.proof ? await checkProof(body.proof, publication.id) : null
        if (proofKey === null) return invalidProof()
    }
    try {
        await save(ctx, {
            live,
            body,
            answers,
            tickets: attached.tickets,
            proofKey,
            // By character, so that no character is cut in two
            userAgent: [...(request.headers.get('user-agent') ?? '')]
                .slice(0, MAX_USER_AGENT)
                .join(''),
        })
    } catch (error) {
        if (error instanceof Refused) return error.response
        if (isStorageFull(error)) return storageFull()
        throw error
    }
    return accepted()
}

routes.post(
    '/forms/public/:token/submit',
    async (request, ctx) => {
        const live = await linkedForm(ctx)
        if (live === null) return unavailable()
        if (!isSameOrigin(request)) return foreignOrigin()
        return submit(request, ctx, live)
    },
    { public: true }
)
