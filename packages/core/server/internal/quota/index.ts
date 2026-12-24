// Without this check, a value that is not a number would mean "no limit", with no message.
import { hooks, reject } from 'ferrobase:server'
import {
    isStorageLimit,
    STORAGE_LIMIT,
} from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import './check-usage'
import './seats'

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
