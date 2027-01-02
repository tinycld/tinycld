// The public routes of the recipe "Share links" of CONVERSION.md, which `recipe.test.ts` of core runs.

import {
    codes,
    type Db,
    files,
    kv,
    log,
    type ReadDb,
    type RouteContext,
    routes,
    tokens,
} from 'ferrobase:server'
import { eq } from '@ferrobase/client/filter'
import { countShareDownload } from '@tinycld/core/server/sharing/count-download'
import { downloadLimitReached, SHARE_LIMITS } from '@tinycld/core/server/sharing/downloads'
import {
    checkShareFile,
    type FindSharedFile,
    type ShareFileUse,
    signShareFiles,
} from '@tinycld/core/server/sharing/file-ticket'
import {
    type CheckedShareLink,
    type FindShareLink,
    resolveShareLink,
    type ShareLinkKey,
} from '@tinycld/core/server/sharing/link'
import { shareOwnerCanHold } from '@tinycld/core/server/sharing/owner'
import { answerShareRequest, answerTicketRequest } from '@tinycld/core/server/sharing/request'
import {
    checkShareSession,
    openShareSession,
    shareTokenOf,
} from '@tinycld/core/server/sharing/session'
import { sharedFileResponse } from '@tinycld/core/server/sharing/shared-file'
import { shareVisitorKind } from '@tinycld/core/server/sharing/visitor'
import { z } from 'zod'
import { fields } from './ferrobase-fields'

const SCOPE = 'sharestub'
const links = fields['sharestub/share_links']
const notFound = () => new Response('Not found', { status: 404 })

const LINK_FIELDS = [
    'token',
    'role',
    'is_active',
    'expires_at',
    'document',
    'owner',
    'downloads',
    'day_downloads',
    'download_day',
] as const

async function rowOf(db: ReadDb, key: ShareLinkKey) {
    const where = 'token' in key ? eq(links.token, key.token) : eq(links.id, key.id)
    const [row] = await db.find('sharestub/share_links', { where, fields: LINK_FIELDS, limit: 1 })
    return row ?? null
}

const findIn =
    (db: ReadDb): FindShareLink =>
    async key => {
        const row = await rowOf(db, key)
        if (row === null) return null
        return {
            id: row.id,
            token: row.token,
            role: row.role,
            isActive: row.is_active,
            expiresAt: row.expires_at,
            target: row.document,
            ownerCanHold: () => shareOwnerCanHold({ db, log }, row.owner, 'sharestub.share'),
        }
    }

const findFileIn =
    (db: ReadDb): FindSharedFile =>
    async (link, record) => {
        if (record !== link.target) return null
        const document = await db.get('sharestub/documents', record)
        return document && { id: document.content, name: document.title }
    }

const countOne = (db: Db, id: string) =>
    countShareDownload(db, {
        read: async tx => {
            const row = await rowOf(tx, { id })
            return (
                row && {
                    count: row.downloads,
                    dayCount: row.day_downloads,
                    day: row.download_day ?? '',
                }
            )
        },
        write: (tx, next) =>
            tx.update('sharestub/share_links', id, {
                downloads: next.count,
                day_downloads: next.dayCount,
                download_day: next.day,
            }),
    })

type PublicContext = RouteContext<true>

const serverOf = (ctx: Pick<PublicContext, 'admin' | 'client'>) => ({
    db: ctx.admin.db,
    kv,
    client: ctx.client,
})

/** The address of the one file of the link, or null when it is gone. */
async function addressOf(db: ReadDb, link: CheckedShareLink, use: ShareFileUse) {
    const what = { records: [link.target], use }
    const [signed] = await signShareFiles({ tokens }, SCOPE, link, what, findFileIn(db))
    if (!signed) return null
    const { fileToken, endsAt } = signed
    return { url: `/api/${SCOPE}/share/file?fileToken=${fileToken}`, endsAt }
}

/**
 * Runs `run` for an open session. A visitor has no user, so no rule gives the link or its counts: the routes use
 * `ctx.admin.db`, and the check of the link or the session is the access.
 */
const withSession = (
    request: Request,
    ctx: PublicContext,
    run: (link: CheckedShareLink) => Promise<Response>
) => {
    const session = shareTokenOf(request) ?? ''
    const check = () => checkShareSession({ tokens }, SCOPE, session, findIn(ctx.admin.db))
    return answerShareRequest(serverOf(ctx), SHARE_LIMITS.link, check, ({ link }) => run(link))
}

const openArgs = z.object({ token: z.string(), visitorId: z.string().optional() })

routes.post(
    '/share/open',
    (request, ctx) => {
        const { db } = ctx.admin
        const check = async () => {
            const { data } = openArgs.safeParse(await request.json().catch(() => null))
            const link = await resolveShareLink(data?.token ?? '', findIn(db))
            return { link, visitorId: data?.visitorId }
        }
        return answerShareRequest(serverOf(ctx), SHARE_LIMITS.link, check, async opened => {
            const document = await db.get('sharestub/documents', opened.link.target)
            if (document === null) return notFound()
            const { link, visitorId } = opened
            const session = await openShareSession({ tokens }, SCOPE, link, visitorId)
            return Response.json({ ...session, name: document.title })
        })
    },
    { public: true }
)

const SIGN_IN = 'sign-in'
const codeArgs = z.object({ email: z.email() })
const signInArgs = z.object({ id: z.string(), code: z.string() })

// The sign-in of a visitor with a code from a mail, for `signInByLink` of the app
routes.post(
    '/share/code',
    (request, ctx) =>
        withSession(request, ctx, async () => {
            const { email } = codeArgs.parse(await request.json())
            const mail = { subject: 'Your code', text: 'Your code: {code}' }
            const asked = { purpose: SIGN_IN, subject: email, ttl: 600_000, mail }
            return Response.json(await codes.issue({ ...asked, proof: 'email' }))
        }),
    { public: true }
)

routes.post(
    '/share/sign-in',
    (request, ctx) =>
        withSession(request, ctx, async () => {
            const { id, code } = signInArgs.parse(await request.json())
            // The address that the code proves: one from the body could be of another person
            const email = await codes.redeem({ id, code, purpose: SIGN_IN })
            const { user } = await ctx.auth.users.ensure({ email, role: 'guest' })
            const reason = 'sign-in from a share link'
            return Response.json(await ctx.auth.sessions.start(user.id, { reason }))
        }),
    { public: true }
)

// Not public: who the signed-in visitor is. The token of the link is in the body, as at the opening
routes.post('/share/visitor', (request, ctx) => {
    const { db } = ctx.admin
    const { user } = ctx
    if (user === null) return new Response('Forbidden', { status: 403 })
    const check = async () => {
        const { data } = openArgs.safeParse(await request.json().catch(() => null))
        return { link: await resolveShareLink(data?.token ?? '', findIn(db)) }
    }
    return answerShareRequest(serverOf(ctx), SHARE_LIMITS.link, check, async ({ link }) => {
        const document = await db.get('sharestub/documents', link.target, { fields: ['owner'] })
        const role = document?.owner === user.id ? 'owner' : null
        return Response.json({ kind: shareVisitorKind(user, role), role })
    })
})

routes.get(
    '/share/document',
    (request, ctx) =>
        withSession(request, ctx, async link => {
            const { db } = ctx.admin
            const document = await db.get('sharestub/documents', link.target)
            const address = await addressOf(db, link, 'view')
            if (document === null || address === null) return notFound()
            const { file, body } = await files.get(document.content)
            await body.cancel()
            return Response.json({
                name: document.title,
                mimeType: file.type,
                size: file.size,
                fileUrl: address.url,
                fileUrlEndsAt: address.endsAt,
                orgName: 'Harbor Dental',
                expiresAt: link.expiresAt,
            })
        }),
    { public: true }
)

routes.post(
    '/share/download',
    (request, ctx) =>
        withSession(request, ctx, async link => {
            const { db } = ctx.admin
            const address = await addressOf(db, link, 'download')
            if (address === null) return notFound()
            if (!(await countOne(db, link.id))) return downloadLimitReached()
            return Response.json({ fileUrl: address.url })
        }),
    { public: true }
)

routes.get(
    '/share/file',
    (request, ctx) => {
        const { db } = ctx.admin
        const check = () => checkShareFile({ tokens }, SCOPE, request, findIn(db), findFileIn(db))
        return answerTicketRequest(serverOf(ctx), SHARE_LIMITS.ticket, check, ({ file, use }) =>
            sharedFileResponse({ files }, file.id, {
                inline: use === 'view',
                name: file.name,
                request,
            })
        )
    },
    { public: true, stream: true }
)
