import { db, log } from 'ferrobase:server'
import { setAddressCore } from '@tinycld/core/server/internal/addressbook/entries'

setAddressCore({
    log,
    async checkPlace() {
        await db.find('core/settings', { limit: 1, fields: ['id'] })
    },
})
