import { hooks } from 'ferrobase:server'
import { refuseLargeValue, SETTING_BYTES } from '@tinycld/core/server/internal/shell/value-size'
import { keepProgress, SETUP_WIZARD } from '@tinycld/core/shared/internal/lib/setup-wizard'

// Only the server sees the writes of two tabs one after the other. Without this, the setup could open again after its end
hooks.before('core/settings', 'update', ({ record, old }) => {
    if (record.app !== SETUP_WIZARD.app || record.name !== SETUP_WIZARD.name) return
    const joined = keepProgress(old.value, record.value)
    // The check of all settings ran before this hook, and the joined value can be larger than the one that it saw
    refuseLargeValue(joined, SETTING_BYTES)
    record.value = joined
})
