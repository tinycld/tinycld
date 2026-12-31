// A person who manages the server (`superuser`) is never a guest, and the app removes neither of the two by itself.
//
// Why `beforeSeat`, although it is an access rule: Ferrobase runs it in the transaction of each change of the role and of
// the mark, also for an admin route, where it runs no hook of `users`. `ferrobase auth` with a stopped server does not run
// it. It does not run for a disabled user, so the rule stops the enable of such a row.
import { hooks, reject } from 'ferrobase:server'

hooks.beforeSeat(({ user, old }) => {
    if (user.role !== 'guest' || !user.superuser) return
    const guestGetsTheRight = old === null || (old.role === 'guest' && !old.superuser)
    throw reject(
        'guest_superuser',
        guestGetsTheRight
            ? 'A guest cannot manage the server. Give this person another role first.'
            : 'A person who manages the server cannot be a guest. Remove that right first.'
    )
})
