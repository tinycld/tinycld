// One request for each file of a visitor: server code has no `FormData`.
import { files, kv, type RouteContext, routes } from 'ferrobase:server'
import {
    HOUR_MS,
    NETWORK_UPLOAD_BYTES,
    NETWORK_UPLOADS,
    UPLOAD_BYTES,
    UPLOAD_PLACE_MS,
    UPLOADS,
    UPLOADS_AT_ONCE,
} from '@tinycld/core/server/internal/forms/web/limits'
import { checkProof } from '@tinycld/core/server/internal/forms/web/pow'
import type { LivePublication } from '@tinycld/core/server/internal/forms/web/publications'
import {
    allowNetwork,
    busy,
    foreignOrigin,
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
import { makeTicket } from '@tinycld/core/server/internal/forms/web/ticket'
import { type BodyFault, watchedBody } from '@tinycld/core/server/internal/forms/web/upload-body'
import { allowRequest } from '@tinycld/core/server/rate-limit'
import { safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { acceptProblem } from '@tinycld/core/shared/internal/lib/web-forms/accept'
import {
    EMPTY_FILE_TEXT,
    fieldLimitMb,
    fileTooLargeText,
    MB,
    wrongTypeText,
} from '@tinycld/core/shared/internal/lib/web-forms/file-limits'
import type { PowProof } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { clientIdSchema } from '@tinycld/core/shared/internal/lib/web-forms/submission'

// The type of the file is what the bytes say: a claim of a visitor must not be stored
const UNKNOWN = 'application/octet-stream'

const unreadable = () => refusal(400, 'unreadable_upload', 'The file could not be read')

/** The client and the file name of the headers, or null when a header is no such thing. */
function senderOf(headers: Headers) {
    const client = clientIdSchema.safeParse(headers.get('x-form-client'))
    if (!client.success) return null
    try {
        const name = safeFileName(decodeURIComponent(headers.get('x-file-name') ?? ''))
        return { client: client.data, name }
    } catch (error) {
        if (error instanceof URIError) return null
        throw error
    }
}

/** A visitor sends the header, so it can be anything. */
function proofOf(header: string | null): PowProof | null {
    try {
        return JSON.parse(header ?? 'null')
    } catch (error) {
        if (error instanceof SyntaxError) return null
        throw error
    }
}

type FileField = Extract<LivePublication['definition']['fields'][number], { kind: 'file' }>

/** One file of a visitor for one field. */
interface Sent {
    field: FileField
    client: string
    name: string
    limitMb: number
    /** The bytes that the upload counts in the limit of its form. */
    length: number
}

const fileRefusal = ({ field }: Sent, status: number, code: string, text: string) =>
    refusal(status, code, text, { [`answers.${field.key}`]: text })

const overLimit = (sent: Sent) =>
    fileRefusal(sent, 413, 'too_large', fileTooLargeText(sent.name, sent.limitMb))

const codeOf = (error: unknown) => (error instanceof Error && 'code' in error ? error.code : null)

/** The answer for a body that `files.put` did not store. It throws what is no fault of the upload. */
function notStored(error: unknown, fault: BodyFault | null, sent: Sent): Response {
    // The fault of the body that this route made, which `files.put` sees only as a cut
    if (fault === 'over_limit') return overLimit(sent)
    if (fault === 'too_slow') {
        const text = `${sent.name} is uploading too slowly. Try again on a better connection.`
        return fileRefusal(sent, 408, 'too_slow', text)
    }
    const code = codeOf(error)
    // The limit of the server, which can be under the limit of the field
    if (code === 'too_large')
        return fileRefusal(sent, 413, 'too_large', `${sent.name} is too large`)
    if (code === 'upload_cut') {
        return fileRefusal(sent, 400, 'upload_cut', 'The upload was cut. Send the file again.')
    }
    if (code === 'limit_exceeded') return busy()
    throw error
}

async function store(request: Request, sent: Sent) {
    const body = request.body ?? new Blob([]).stream()
    const { stream, fault } = watchedBody(body, sent.limitMb * MB)
    try {
        return await files.put(stream, { name: sent.name, type: UNKNOWN })
    } catch (error) {
        return notStored(error, fault(), sent)
    }
}

/**
 * The refusal of the upload, or null when it fits in the limits and counts. The network first, so that the limits of the
 * form count only what its limits let through. A visitor has no record to count on, so `kv` counts.
 */
async function overRate(ctx: RouteContext<true>, publication: string, bytes: number) {
    // In each pair the bytes first: with the same window, a refusal of the bytes then uses up no upload
    const isNetworkAllowed =
        (await allowNetwork(ctx, { ...NETWORK_UPLOAD_BYTES, cost: bytes }, publication)) &&
        (await allowNetwork(ctx, NETWORK_UPLOADS, publication))
    if (!isNetworkAllowed) {
        return tooMany(HOUR_MS, 'Too many files from your network. Try again in an hour.')
    }
    const server = { db: ctx.admin.db, kv }
    const isAllowed =
        (await allowRequest(server, { ...UPLOAD_BYTES, cost: bytes }, publication)) &&
        (await allowRequest(server, UPLOADS, publication))
    if (isAllowed) return null
    return tooMany(HOUR_MS, 'This form has received too many files. Try again in an hour.')
}

/** A free place for one upload of the form, as the key that frees it, or null. */
async function takePlace(publication: string) {
    for (let place = 0; place < UPLOADS_AT_ONCE; place++) {
        const key = `forms.uploading:${publication}:${place}`
        // It ends by itself for a call that could not free it
        if (await kv.set(key, 1, { ttl: UPLOAD_PLACE_MS, ifAbsent: true })) return key
    }
    return null
}

async function receive(request: Request, ctx: RouteContext<true>, publication: string, sent: Sent) {
    const refused = await overRate(ctx, publication, sent.length)
    if (refused !== null) return refused
    const stored = await store(request, sent)
    if (stored instanceof Response) return stored
    const claimed = request.headers.get('content-type') ?? ''
    const { id: file, size, type } = stored
    const { field, client, name } = sent
    // It would fill a required field with nothing
    if (size === 0) {
        await files.delete(file)
        return fileRefusal(sent, 400, 'empty_file', EMPTY_FILE_TEXT)
    }
    if (acceptProblem(field.accept, { name, claimed, found: type })) {
        await files.delete(file)
        return fileRefusal(sent, 400, 'invalid_file', wrongTypeText(name))
    }
    const data = { file, field: field.key, size, name }
    const ticket = await makeTicket(publication, client, data)
    return Response.json({ ticket, name, size, type })
}

async function upload(
    request: Request,
    ctx: RouteContext<true>,
    { publication }: LivePublication,
    field: FileField
) {
    const sender = senderOf(request.headers)
    if (sender === null) return unreadable()
    const limitMb = fieldLimitMb(field, publication.max_upload_mb)
    const header = request.headers.get('content-length')
    // With no length, the whole limit of the field counts
    const length = header === null ? limitMb * MB : Number(header)
    const sent: Sent = { field, ...sender, limitMb, length }
    if (length > limitMb * MB) return overLimit(sent)

    const stamp = await checkStamp(request.headers.get('x-form-stamp') ?? '', publication.id)
    if (stamp === 'too_fast') return tooFast()
    if (stamp === 'invalid') return invalidStamp()
    if (publication.require_pow) {
        const proof = proofOf(request.headers.get('x-form-proof'))
        // The submit uses it up: one proof is for all files of a submission
        if (proof === null || (await checkProof(proof, publication.id)) === null) {
            return invalidProof()
        }
    }
    // Before the limits count, so that an upload with no place uses up nothing
    const place = await takePlace(publication.id)
    if (place === null) return busy()
    try {
        return await receive(request, ctx, publication.id, sent)
    } finally {
        await kv.delete(place)
    }
}

routes.post(
    '/forms/public/:token/files/:field',
    async (request, ctx) => {
        const live = await linkedForm(ctx)
        if (live === null) return unavailable()
        if (!isSameOrigin(request)) return foreignOrigin()
        const field = live.definition.fields.find(f => f.key === ctx.params.field)
        if (field?.kind !== 'file') return refusal(404, 'unknown_field', 'Not a file field')
        return upload(request, ctx, live, field)
    },
    { public: true, stream: true }
)
