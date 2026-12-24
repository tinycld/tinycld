import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

guardPackageWrites({ hooks, reject }, 'notestub', ['notestub/notes'])

/** A note with this title is a thing that the others need: the person who has it cannot leave with no new owner. */
const KEY = 'The only key'

// In the phase `before`, because the notes still have their old owner. `db` has full authority: it only reads the notes of
// the leaver, to count them.
hooks.offboard.before(async ({ user, to, self, db }) => {
    const keys = await db.find('notestub/notes', {
        where: { owner: { _eq: user.id }, title: { _eq: KEY } },
    })
    if (keys.length > 0 && to === null) {
        const who = self ? 'You have' : 'This person has'
        throw reject('only_key', `${who} the only key. Give the key to another person first.`)
    }
    // The dialog leaves out a count that is zero
    return { keysHandedOver: keys.length, draftsClosed: 0 }
})
