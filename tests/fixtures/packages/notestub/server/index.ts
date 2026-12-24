import {
    can,
    hooks,
    jobs,
    log,
    newId,
    push,
    type Rec,
    reject,
    routes,
    type Tx,
} from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
import { commentProblem } from '@tinycld/core/shared/lib/comments'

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
const { notifyMentions, withdrawNotifications } = bindNotifications(
    { jobs, log, newId, push },
    'notestub'
)

const TITLE_MAX = 200

// A text field of the schema has no maximum
function refuseTooLong({ title }: { title: string }) {
    if (title.length <= TITLE_MAX) return
    const message = `A title has at most ${TITLE_MAX} characters.`
    throw reject('title_too_long', message, { field: 'title' })
}

hooks.before(NOTES, 'create', ({ record }) => refuseTooLong(record))
hooks.before(NOTES, 'update', ({ record }) => refuseTooLong(record))
hooks.before(NOTES, 'delete', ({ record: { id } }) =>
    withdrawNotifications({ collection: NOTES, id })
)

/** Checks the text of a comment, and tells the people whom it mentions. */
async function takeComment(record: Rec<typeof COMMENTS>, db: Tx) {
    const problem = commentProblem(record.body)
    if (problem !== null) throw reject('bad_comment', problem, { field: 'body' })
    await notifyMentions(db, {
        type: 'comment_mention',
        comment: {
            collection: COMMENTS,
            id: record.id,
            body: record.body,
            author: record.author,
            authorName: record.author_name,
        },
        target: { collection: NOTES, id: record.note },
        path: `/a/notestub?note=${record.note}&thread=${record.parent_id ?? record.id}`,
    })
}

hooks.before(COMMENTS, 'create', ({ record, db }) => takeComment(record, db))
hooks.before(COMMENTS, 'update', async ({ record, old, user, db }) => {
    if (record.body === old.body) return
    // The rule lets each member resolve a thread
    if (user !== null && user.id !== old.author) {
        throw reject('not_yours', 'Only the author can change the text of a comment.')
    }
    await takeComment(record, db)
})

/** A spec of a long list cannot write each comment on the screen. The comment with the lowest number is the oldest. */
routes.post('/many-comments', async (request, { user, db }) => {
    if (user === null) return new Response('Forbidden', { status: 403 })
    const { note, place, first, count } = await request.json()
    for (let number = first; number < first + count; number++) {
        await db.create(COMMENTS, {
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
