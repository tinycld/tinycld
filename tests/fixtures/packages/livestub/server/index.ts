import { routes } from 'ferrobase:server'

const PAGES = 'livestub/pages'

// No user can read a derived field, so the page asks here for the text that the server stored
routes.get('/stored', async (request, { user, db, admin }) => {
    if (user === null) return new Response('Forbidden', { status: 403 })
    const id = new URL(request.url).searchParams.get('page') ?? ''
    // With the rules of the caller: this decides who can ask
    if ((await db.get(PAGES, id)) === null) return new Response('Not found', { status: 404 })
    // Full authority, because the rules hide a derived field from each user. The text is of a document that the caller
    // can open
    const stored = await admin.db.get(PAGES, id)
    const text = stored !== null && 'body_text' in stored ? stored.body_text : null
    return Response.json({ text })
})
