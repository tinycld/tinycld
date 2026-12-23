import { hooks, reject } from 'ferrobase:server'

// The rules cannot compare the old row with the new one. The read rule of a run looks at the scope that its rule has
// now, so a change of the scope would give the old runs to other readers.
hooks.before('core/rules', 'update', ({ record, old }) => {
    if (record.scope !== old.scope) {
        throw reject('rule_scope_fixed', 'A rule stays personal or for the organization.', {
            field: 'scope',
        })
    }
})
