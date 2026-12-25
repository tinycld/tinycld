import { hooks, reject, routes } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

guardPackageWrites({ hooks, reject }, 'notestub', ['notestub/notes'])

const TITLE_MAX = 200

// A text field of the schema has no maximum
function refuseTooLong({ title }: { title: string }) {
    if (title.length <= TITLE_MAX) return
    const message = `A title has at most ${TITLE_MAX} characters.`
    throw reject('title_too_long', message, { field: 'title' })
}

hooks.before('notestub/notes', 'create', ({ record }) => refuseTooLong(record))
hooks.before('notestub/notes', 'update', ({ record }) => refuseTooLong(record))

/** A note with this title is a thing that the others need: the person who has it cannot leave with no new owner. */
const KEY = 'The only key'

// In the phase `before`, because the notes still have their old owner. `db` has full authority: it only reads the notes of
// the leaver, to count them.
hooks.offboard.before(async ({ user, to, self, db }) => {
    const [group] = await db.aggregate('notestub/notes', {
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
    const reports = await db.find('core/reports', { where: { owner: { _eq: user.id } } })
    return Response.json(reports.map(({ title }) => title))
})
