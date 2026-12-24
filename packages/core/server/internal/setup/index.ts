import { hooks } from 'ferrobase:server'
import { keepProgress, SETUP_WIZARD } from '@tinycld/core/shared/internal/lib/setup-wizard'

// Only the server sees the writes of two tabs one after the other. Without this, the setup could open again after its end
hooks.before('core/settings', 'update', ({ record, old }) => {
    if (record.app !== SETUP_WIZARD.app || record.name !== SETUP_WIZARD.name) return
    record.value = keepProgress(old.value, record.value)
})
