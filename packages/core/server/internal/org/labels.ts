import { hooks, reject } from 'ferrobase:server'

// The rules let a manager write both kinds, and they cannot compare the old row with the new one. A shared label that
// becomes personal would go away from the items of all other users.
hooks.before('core/labels', 'update', ({ record, old }) => {
    if (record.scope !== old.scope || record.user !== old.user) {
        throw reject('label_scope_fixed', 'A label stays shared or personal.', { field: 'scope' })
    }
})
