import { can, cron, hooks, jobs, kv, log, newId, push, reject, routes } from 'ferrobase:server'
import { bindComments } from '@tinycld/core/server/comments'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { guardPackageWrites, requirePackageWrite } from '@tinycld/core/server/pkgaccess'

const NOTES = 'notestub/notes'
const COMMENTS = 'notestub/comments'

guardPackageWrites({ hooks, reject }, 'notestub', [NOTES, COMMENTS])

const kind = { package: 'notestub', isMutable: true }
provideNotificationKinds('notestub', [
    { ...kind, type: 'notestub_ready', access: 'self' },
    { ...kind, type: 'notestub_failed', access: 'administrators' },
    {
        ...kind,
        type: 'comment_mention',
        access: 'record',
        canRead: async (reader, { id }, db) => {
            const note = await db.get(NOTES, id)
            return note !== null && can(reader, 'read', NOTES, note)
        },
    },
])
const notifications = bindNotifications({ jobs, log, newId, push }, 'notestub')

const TITLE_MAX = 200
/** The notes and the reports of one read. */
const NOTES_PART = 500
const REPORTS_PART = 500

// A text field of the schema has no maximum
function refuseTooLong({ title }: { title: string }) {
    if (title.length <= TITLE_MAX) return
    const message = `A title has at most ${TITLE_MAX} characters.`
    throw reject('title_too_long', message, { field: 'title' })
}

hooks.before(NOTES, 'create', ({ record }) => refuseTooLong(record))
hooks.before(NOTES, 'update', ({ record }) => refuseTooLong(record))
hooks.before(NOTES, 'delete', ({ record: { id } }) =>
    notifications.withdrawNotifications({ collection: NOTES, id })
)

bindComments(
    { cron, hooks, kv, reject, notifications },
    {
        collection: COMMENTS,
        target: { collection: NOTES, field: 'note' },
        type: 'comment_mention',
        pathOf: ({ id, note, parent_id }) => `/a/notestub?note=${note}&thread=${parent_id ?? id}`,
    }
)

/**
 * A spec of a long list cannot write each comment on the screen. The comment with the lowest number is the oldest. The
 * writes have full authority, because a user can save only 50 comments in 10 s. So the route looks itself if the user can
 * write in the package and read the note.
 */
routes.post('/many-comments', async (request, { user, db, admin }) => {
    if (user === null) return new Response('Forbidden', { status: 403 })
    await requirePackageWrite({ db: admin.db, reject }, user, 'notestub')
    const { note, place, first, count } = await request.json()
    if ((await db.get(NOTES, note)) === null) return new Response('Not found', { status: 404 })
    for (let number = first; number < first + count; number++) {
        await admin.db.create(COMMENTS, {
            note,
            place,
            parent_id: null,
            body: `Comment ${number}`,
            resolved_at: null,
            author: user.id,
            author_name: null,
            created_at: number,
        })
    }
    return Response.json({})
})

/** A note with this title is a thing that the others need: the person who has it cannot leave with no new owner. */
const KEY = 'The only key'

// In the phase `before`, because the notes still have their old owner. `db` has full authority: it only reads the notes of
// the leaver, to count them.
hooks.offboard.before(async ({ user, to, self, db }) => {
    const [group] = await db.aggregate(NOTES, {
        where: { owner: { _eq: user.id }, title: { _eq: KEY } },
        measures: [{ fn: 'count', as: 'keys' }],
    })
    const keys = Number(group.values.keys)
    if (keys > 0 && to === null) {
        const who = self ? 'You have' : 'This person has'
        throw reject('only_key', `${who} the only key. Give the key to another person first.`)
    }
    // The dialog leaves out a count that is zero
    return { keysHandedOver: keys, draftsClosed: 0 }
})

// A guest can neither read nor change a note, so nobody could manage the notes of one. The manager who removes the
// leaver gets them, also those that the guest has from an earlier time.
hooks.offboard(async ({ to, actor, db }) => {
    if (to?.role !== 'guest') return
    if (actor === null) throw reject('no_manager', 'Give the notes to a member.')
    let notesGivenToYou = 0
    // Each part moves its notes, so the next read gives the rest
    for (let isDone = false; !isDone; ) {
        const notes = await db.find('notestub/notes', {
            where: { owner: { _eq: to.id } },
            fields: ['id'],
            limit: NOTES_PART,
        })
        for (const { id } of notes) await db.update('notestub/notes', id, { owner: actor.id })
        notesGivenToYou += notes.length
        isDone = notes.length < NOTES_PART
    }
    return { notesGivenToYou }
})

// Core has no screen that makes or shows a report yet. These two act for the caller, with the rules of that user.
routes.post('/reports', async (request, { user, db }) => {
    if (user === null) return new Response('Forbidden', { status: 403 })
    const { title, published, sharedWith } = await request.json()
    const spec = { source: 'notestub.notes' }
    const report = await db.create('core/reports', { owner: user.id, title, published, spec })
    if (sharedWith !== undefined) {
        const share = { report: report.id, user: sharedWith, role: 'viewer' as const }
        await db.create('core/report_shares', share)
    }
    return Response.json(null)
})

/** The titles of the reports that the caller owns. */
routes.get('/reports', async (_request, { user, db }) => {
    if (user === null) return new Response('Forbidden', { status: 403 })
    const titles: string[] = []
    for (let after = ''; ; ) {
        const reports = await db.find('core/reports', {
            where: { owner: { _eq: user.id }, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['title'],
            limit: REPORTS_PART,
        })
        titles.push(...reports.map(({ title }) => title))
        const last = reports.at(-1)
        if (last === undefined || reports.length < REPORTS_PART) return Response.json(titles)
        after = last.id
    }
})
