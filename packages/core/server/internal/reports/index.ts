import { hooks } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'
import './catalog-route'
import './saved'
import './shares'

// After the other `beforeCommit` hooks, which the imports register
auditCollection({ hooks }, 'core/reports', {
    label: 'title',
    // A definition can have 128 KiB
    redact: ['spec', 'broken'],
    // Each manager reads the log, and only the owner and the shares read a draft. A redacted title is no label either
    redactRecord: ({ published }) => (published ? [] : ['title', 'description', 'source']),
})
auditCollection({ hooks }, 'core/report_shares')
