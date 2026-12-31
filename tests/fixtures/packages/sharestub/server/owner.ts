// What the owner of a link does in a real package: the link itself, and each way in which it ends.

import { files, routes } from 'ferrobase:server'
import { eq } from '@ferrobase/client/filter'
import { newShareToken } from '@tinycld/core/server/sharing/link'
import { fields } from './ferrobase-fields'

/** Stores the body as a document of the user, with a link to it. The answer has the token of the link. */
routes.post('/documents', async (request, ctx) => {
    if (ctx.user === null) return new Response('Forbidden', { status: 403 })
    const name = new URL(request.url).searchParams.get('name') ?? 'file'
    const type = request.headers.get('Content-Type') ?? undefined
    const { id: content } = await files.put(await request.arrayBuffer(), { name, type })
    // Full authority: the fixture has no screen and no create rule for a document or a link
    const { db } = ctx.admin
    const document = await db.create('sharestub/documents', {
        title: name,
        content,
        owner: ctx.user.id,
    })
    const token = newShareToken()
    await db.create('sharestub/share_links', {
        token,
        role: 'viewer',
        is_active: true,
        document: document.id,
        owner: ctx.user.id,
    })
    return Response.json({ token })
})

const links = fields['sharestub/share_links']

/** Changes the link of the body: `{ token, change }`. */
routes.post('/change', async (request, ctx) => {
    const { token, change } = await request.json()
    // Full authority: a spec changes the link as no client can
    const { db } = ctx.admin
    const where = eq(links.token, String(token))
    const [link] = await db.find('sharestub/share_links', {
        where,
        fields: ['document', 'downloads'],
        limit: 1,
    })
    if (!link) return new Response('Not found', { status: 404 })
    if (change === 'close') await db.update('sharestub/share_links', link.id, { is_active: false })
    if (change === 'end') await db.update('sharestub/share_links', link.id, { expires_at: 1 })
    if (change === 'delete') await db.delete('sharestub/documents', link.document)
    return Response.json({ downloads: link.downloads })
})
