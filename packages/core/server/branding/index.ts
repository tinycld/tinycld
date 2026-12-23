import type { files, log, ReadDb } from 'ferrobase:server'
import { LOG_CONTEXT, readBrandingRow } from '@tinycld/core/server/internal/branding/read'
import {
    LOGO_MAX_BYTES,
    type LogoType,
    logoTypeOf,
} from '@tinycld/core/shared/internal/lib/logo-file'
import { DEFAULT_BRAND_COLOR, isValidColor } from '@tinycld/core/shared/lib/branding'

/** The parts of `ferrobase:server` that a read of the branding uses. */
export interface BrandingServer {
    db: Pick<ReadDb, 'get'>
    files: Pick<typeof files, 'get'>
    log: typeof log
}

export interface Logo {
    logo: Uint8Array | null
    logoType: LogoType | null
}

export interface Branding extends Logo {
    /** Empty when nobody chose a name. */
    name: string
    /** `#rrggbb` in lower case. */
    color: string
}

/**
 * The name, the logo and the color of the organization, for a document: `loadBranding({ db, files, log })`. It never
 * throws: what is not there or cannot be read has its default, and a failure is in the log. `files` does not work in a
 * hook before the commit or in a transaction, so call it in a route, a function, a job or an `after` hook.
 */
export async function loadBranding(server: BrandingServer): Promise<Branding> {
    const row = await readBrandingRow(server)
    const color = row?.brand_color ?? ''
    return {
        name: row?.name ?? '',
        ...(await readLogo(server, row?.logo ?? null)),
        // A document can put it in its style, so a text that is no color must not go there
        color: isValidColor(color) ? color.toLowerCase() : DEFAULT_BRAND_COLOR,
    }
}

/**
 * The bytes of a stored logo, for a package with a logo of its own too. Null for no file, and null with one line in the
 * log for a file that is gone, that cannot be read, that is too large or that is no logo.
 */
export async function readLogo(
    { files, log }: Pick<BrandingServer, 'files' | 'log'>,
    fileId: string | null
): Promise<Logo> {
    const none = { logo: null, logoType: null }
    if (fileId === null) return none
    try {
        const { file, body } = await files.get(fileId)
        const { type, size } = file
        if (size > LOGO_MAX_BYTES) await body.cancel()
        else {
            const logo = new Uint8Array(await new Response(body).arrayBuffer())
            // Not `type`: for bytes that the server does not know, it is what the client said, and the schema takes it
            const logoType = logoTypeOf(logo)
            if (logoType !== null) return { logo, logoType }
        }
        log.warn(LOG_CONTEXT, 'logo_refused', { file: fileId, type, size })
    } catch (error) {
        log.warn(LOG_CONTEXT, 'logo_unreadable', { file: fileId, error: String(error) })
    }
    return none
}
