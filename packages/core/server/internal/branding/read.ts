import type { log, ReadDb } from 'ferrobase:server'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'

/** The context of each log line about the branding. */
export const LOG_CONTEXT = 'core.branding'

/** The row of the organization, or null when nobody saved one, or when the read fails: then the log has one line. */
export async function readBrandingRow(server: { db: Pick<ReadDb, 'get'>; log: typeof log }) {
    try {
        return await server.db.get('core/org_branding', ORG_ROW_ID)
    } catch (error) {
        server.log.error(LOG_CONTEXT, 'branding_unreadable', { error: String(error) })
        return null
    }
}
