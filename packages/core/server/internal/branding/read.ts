import type { files, log, ReadDb } from 'ferrobase:server'
import {
    isLogoType,
    LOGO_MAX_BYTES,
    type LogoType,
} from '@tinycld/core/shared/internal/lib/logo-file'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'

const CONTEXT = 'core.branding'

/** The parts of `ferrobase:server` that a read of the branding uses. */
export interface BrandingServer {
    db: Pick<ReadDb, 'get'>
    files: Pick<typeof files, 'get'>
    log: typeof log
}

/** The row of the organization, or null when nobody saved one, or when the read fails: then the log has one line. */
export async function readBrandingRow({ db, log }: Pick<BrandingServer, 'db' | 'log'>) {
    try {
        return await db.get('core/org_branding', ORG_ROW_ID)
    } catch (error) {
        log.error(CONTEXT, 'branding_unreadable', { error: String(error) })
        return null
    }
}

/**
 * Gives the stored logo to `use`, which reads or cancels `body`. The result is null, with one line in the log, for a file
 * that is gone, that cannot be read, or that is no logo. The schema refuses such a file, but it checks only at a write.
 */
export async function withLogo<T>(
    { files, log }: Pick<BrandingServer, 'files' | 'log'>,
    id: string,
    use: (type: LogoType, body: ReadableStream<Uint8Array>) => Promise<T>
): Promise<T | null> {
    try {
        const { file, body } = await files.get(id)
        const { type, size } = file
        if (isLogoType(type) && size <= LOGO_MAX_BYTES) return await use(type, body)
        await body.cancel()
        log.warn(CONTEXT, 'logo_refused', { file: id, type, size })
    } catch (error) {
        log.warn(CONTEXT, 'logo_unreadable', { file: id, error: String(error) })
    }
    return null
}
