// `readClassifierSettings` uses the default for a wrong value. Without this check, nobody would hear of it, and the row
// could hold a text of 64 KiB that each step reads.

import { hooks, reject } from 'ferrobase:server'
import {
    CLASSIFIER_SETTINGS,
    type NumberSetting,
} from '@tinycld/core/shared/internal/lib/classifier-settings'

interface SettingRow {
    app: string
    name: string
    value?: unknown
}

const SETTINGS: ReadonlyMap<string, NumberSetting> = new Map(
    Object.values(CLASSIFIER_SETTINGS).map(setting => [setting.name, setting])
)

const settingOf = ({ app, name }: SettingRow) => (app === 'core' ? SETTINGS.get(name) : undefined)

function check(row: SettingRow) {
    const setting = settingOf(row)
    if (setting === undefined) return
    const { value } = row
    const { min, max } = setting
    if (typeof value === 'number' && value >= min && value <= max) return
    const limits = max === Number.MAX_VALUE ? `${min} or more` : `from ${min} to ${max}`
    throw reject('bad_setting', `The value is a number, ${limits}.`, { field: 'value' })
}

hooks.before('core/settings', 'create', ({ record }) => check(record))

hooks.before('core/settings', 'update', ({ record, old }) => {
    // A rename gives the default back with no message
    if (settingOf(old) !== undefined && settingOf(record) !== settingOf(old)) {
        throw reject('bad_setting', 'A setting of the classifier keeps its name.', {
            field: record.app === old.app ? 'name' : 'app',
        })
    }
    check(record)
})
