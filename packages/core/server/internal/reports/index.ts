import { hooks } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'
import './catalog-route'
import './current'
import './email-status-route'
import './routes'
import './saved'
import './shares'
import './validate-route'

// After the other `beforeCommit` hooks, which the imports register
auditCollection({ hooks }, 'core/reports', {
    label: 'title',
    // A definition can be large
    redact: ['spec', 'broken'],
    // Each manager reads the log, and only the owner and the shares read a draft. A redacted title is no label either
    redactRecord: ({ published }) => (published ? [] : ['title', 'description', 'source']),
})
auditCollection({ hooks }, 'core/report_shares')
