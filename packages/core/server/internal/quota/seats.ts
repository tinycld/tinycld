// The limit of the seats. Ferrobase runs the hook in the transaction of the write, so two writes cannot take the last seat
// together. It does not run for an accept of an invite, a new name, a disable or a delete.
import { hooks, reject } from 'ferrobase:server'
import { seatsTaken, usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { serverLimit } from './limits'
import { noFreeSeat } from './messages'

// The operator runs the seed. The setup makes the first owner, without whom nobody can use the server or free a seat.
const NEEDS_NO_FREE_SEAT: ReadonlySet<string> = new Set(['seed', 'setup'])

hooks.beforeSeat(({ kind, user, old, seats }) => {
    // The server does not start with a value that is not a whole number, so 0 here is what the operator wants
    const limit = serverLimit('maxUsers')
    if (limit === 0 || NEEDS_NO_FREE_SEAT.has(kind)) return
    if (!usesSeat({ ...user, deleted: false })) return
    // Such as a member who becomes an admin: this works also with more seats in use than the limit
    if (old !== null && usesSeat({ ...old, deleted: false })) return
    const used = seatsTaken(seats.byRole)
    if (used >= limit) throw reject('no_free_seat', noFreeSeat(used, limit))
})
