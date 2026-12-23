import {
    type BrandingServer,
    readBrandingRow,
    withLogo,
} from '@tinycld/core/server/internal/branding/read'
import type { LogoType } from '@tinycld/core/shared/internal/lib/logo-file'
import { DEFAULT_BRAND_COLOR } from '@tinycld/core/shared/lib/branding'

export type { BrandingServer }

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
    return {
        name: row?.name ?? '',
        ...(await readLogo(server, row?.logo ?? null)),
        color: row?.brand_color ?? DEFAULT_BRAND_COLOR,
    }
}

/** The bytes of a stored logo, for a package with a logo of its own too. Null, as in `loadBranding`, for no logo. */
export async function readLogo(
    server: Pick<BrandingServer, 'files' | 'log'>,
    fileId: string | null
): Promise<Logo> {
    const none = { logo: null, logoType: null }
    if (fileId === null) return none
    const found = await withLogo(server, fileId, async (logoType, body) => ({
        logo: new Uint8Array(await new Response(body).arrayBuffer()),
        logoType,
    }))
    return found ?? none
}
