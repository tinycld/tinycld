import { hooks, jobs, log, newId, push, reject } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

guardPackageWrites({ hooks, reject }, 'notestub', ['notestub/notes'])

const kind = { package: 'notestub', isMutable: true }
provideNotificationKinds('notestub', [
    { ...kind, type: 'notestub_ready', access: 'self' },
    { ...kind, type: 'notestub_failed', access: 'administrators' },
])
// The client asks for the row, so no code here sends one
bindNotifications({ jobs, log, newId, push }, 'notestub')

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
