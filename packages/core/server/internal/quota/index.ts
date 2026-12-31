// The storage of core, and the check of the limit of the organization. Without it, a value that is not a number would mean
// "no limit", with no message.
import { cron, hooks, jobs, log, reject } from 'ferrobase:server'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'
import {
    isStorageLimit,
    STORAGE_LIMIT,
} from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import './check-usage'
import './seats'

// All the files of core that count, in one call. A file of a visitor has no owner: only the limit of the organization
// counts it
registerStorageSources({ cron, hooks, jobs, log, reject }, [
    { package: 'core', collection: 'core/form_submission_files', sizeField: 'size' },
])

interface SettingRow {
    app: string
    name: string
    value: unknown
}

const isStorageLimitRow = (row: SettingRow) =>
    row.app === STORAGE_LIMIT.app && row.name === STORAGE_LIMIT.name

function check(row: SettingRow): void {
    if (isStorageLimitRow(row) && !isStorageLimit(row.value)) {
        throw reject('bad_limit', 'The limit is a whole number of bytes, 0 or more.', {
            field: 'value',
        })
    }
}

hooks.before('core/settings', 'create', ({ record }) => check(record))

hooks.before('core/settings', 'update', ({ record, old }) => {
    // A rename takes the limit away with no message
    if (isStorageLimitRow(old) && !isStorageLimitRow(record)) {
        throw reject('bad_limit', 'The storage limit keeps its name.', {
            field: record.app === old.app ? 'name' : 'app',
        })
    }
    check(record)
})
