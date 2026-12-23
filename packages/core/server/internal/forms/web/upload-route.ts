// One request for each file of a visitor: server code has no `FormData`.
import { files, kv, type RouteContext, routes } from 'ferrobase:server'
import { HOUR_MS, UPLOAD_BYTES, UPLOADS } from '@tinycld/core/server/internal/forms/web/limits'
import { checkProof } from '@tinycld/core/server/internal/forms/web/pow'
import type { LivePublication } from '@tinycld/core/server/internal/forms/web/publications'
import {
    foreignOrigin,
    invalidProof,
    invalidStamp,
    isSameOrigin,
    linkedForm,
    refusal,
    tooFast,
    unavailable,
} from '@tinycld/core/server/internal/forms/web/requests'
import { checkStamp } from '@tinycld/core/server/internal/forms/web/stamp'
import { makeTicket } from '@tinycld/core/server/internal/forms/web/ticket'
import { allowRequest, tooManyRequests } from '@tinycld/core/server/rate-limit'
import { acceptProblem } from '@tinycld/core/shared/internal/lib/web-forms/accept'
import {
    fieldLimitMb,
    fileTooLargeText,
    MB,
    wrongTypeText,
} from '@tinycld/core/shared/internal/lib/web-forms/file-limits'
import type { PowProof } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { safeFileName } from '@tinycld/core/shared/internal/lib/web-forms/safe-file-name'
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

/** `body`, which fails at the first byte over `limit`. Its rest is not read. */
function capped(body: ReadableStream<Uint8Array>, limit: number) {
    const reader = body.getReader()
    let read = 0
    let isOver = false
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const { done, value } = await reader.read()
            if (done) return controller.close()
            read += value.byteLength
            if (read <= limit) return controller.enqueue(value)
            isOver = true
            controller.error(new Error('over the limit'))
            await reader.cancel()
        },
    })
    return { stream, isOver: () => isOver }
}

/** The stored file, or null when the body is over the limit: then no file is stored. */
async function store(request: Request, name: string, limit: number) {
    const { stream, isOver } = capped(request.body ?? new Blob([]).stream(), limit)
    try {
        return await files.put(stream, { name, type: UNKNOWN })
    } catch (error) {
        if (isOver()) return null
        throw error
    }
}

/** True when the upload fits in both limits of the form. A visitor has no record to count on, so `kv` counts. */
async function allowUpload(ctx: RouteContext<true>, publication: string, bytes: number) {
    const server = { db: ctx.admin.db, kv }
    if (!(await allowRequest(server, UPLOADS, publication))) return false
    return allowRequest(server, { ...UPLOAD_BYTES, cost: bytes }, publication)
}

type FileField = Extract<LivePublication['definition']['fields'][number], { kind: 'file' }>

async function upload(
    request: Request,
    ctx: RouteContext<true>,
    { publication }: LivePublication,
    field: FileField
) {
    const sender = senderOf(request.headers)
    if (sender === null) return unreadable()
    const limitMb = fieldLimitMb(field, publication.max_upload_mb)
    const limit = limitMb * MB
    const tooLarge = () => {
        const text = fileTooLargeText(sender.name, limitMb)
        return refusal(413, 'too_large', text, { [`answers.${field.key}`]: text })
    }
    const header = request.headers.get('content-length')
    // With no length, the whole limit of the field counts
    const length = header === null ? limit : Number(header)
    if (length > limit) return tooLarge()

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
    if (!(await allowUpload(ctx, publication.id, length))) return tooManyRequests(HOUR_MS)

    const stored = await store(request, sender.name, limit)
    if (stored === null) return tooLarge()
    const claimed = request.headers.get('content-type') ?? ''
    const { id: file, size, type } = stored
    if (acceptProblem(field.accept, { name: sender.name, claimed, found: type })) {
        await files.delete(file)
        const text = wrongTypeText(sender.name)
        return refusal(400, 'invalid_file', text, { [`answers.${field.key}`]: text })
    }
    const data = { file, field: field.key, size, name: sender.name }
    const ticket = await makeTicket(publication.id, sender.client, data)
    return Response.json({ ticket, name: sender.name, size, type })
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
