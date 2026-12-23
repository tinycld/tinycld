import { hooks } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'

const SECRET = /secret|token|password/i

auditCollection({ hooks }, 'core/labels', {
    label: 'name',
    // Only its user reads a personal label, and each manager reads the log
    redactRecord: ({ scope }) => (scope === 'personal' ? ['name'] : []),
})
// Its field `label` holds an id, not a text
auditCollection({ hooks }, 'core/label_assignments', { label: [] })
auditCollection({ hooks }, 'core/settings', {
    label: ['app', 'name'],
    redactRecord: ({ app, name }) => (SECRET.test(`${app} ${name}`) ? ['value'] : []),
})
auditCollection({ hooks }, 'core/org_pkg_access')
auditCollection({ hooks }, 'user_groups', { label: 'name' })
auditCollection({ hooks }, 'group_members')
auditCollection({ hooks }, 'core/rules', {
    label: 'name',
    // Only its user reads a personal rule
    redactRecord: ({ scope }) =>
        scope === 'personal'
            ? ['name', 'trigger_ref', 'trigger_config', 'conditions', 'actions']
            : [],
})
