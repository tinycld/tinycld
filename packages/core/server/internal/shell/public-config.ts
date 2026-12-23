import { config, type Db, kv, log, routes } from 'ferrobase:server'
import { readBrandingRow } from '@tinycld/core/server/internal/branding/read'
import {
    httpsAddressSchema,
    type PublicConfig,
} from '@tinycld/core/shared/internal/lib/public-config'

/** The text of a setting of core, or null when the operator gave none. */
function setting(key: 'sentryDsn' | 'environment' | 'privacyUrl' | 'sourceUrl'): string | null {
    const value = config.get(key)
    return typeof value === 'string' && value !== '' ? value : null
}

async function hashOf(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const REFUSED =
    'the setting has no effect: it must be an https address with an ASCII host name and no user name'

/** One line for each wrong value. The store keeps the mark, because a route has no memory between two calls. */
async function warnOnce(key: string, value: string): Promise<void> {
    // A hash, and no value in the line: the value can have a password
    const mark = `public-config.refused:${key}:${await hashOf(value)}`
    // Without the mark the line comes again, which is better than no answer for the visitor
    const isNew = await kv.set(mark, true, { ifAbsent: true }).catch(() => true)
    if (isNew) log.warn('core.public-config', REFUSED, { setting: key })
}

async function linkSetting(key: 'privacyUrl' | 'sourceUrl'): Promise<string | null> {
    const value = setting(key)
    if (value === null || httpsAddressSchema.safeParse(value).success) return value
    await warnOnce(key, value)
    return null
}

/** The name and the logo of the organization. A failure gives null values, because the app must open without them. */
async function orgOf(db: Db): Promise<PublicConfig['org']> {
    const row = await readBrandingRow({ db, log })
    return {
        name: row?.name ?? null,
        // It does not open the file: each visitor asks this route
        logoUrl: row?.logo ? `/api/files/${row.logo}` : null,
        logoCrop: row?.logo_crop ?? null,
    }
}

// What the app needs before a user signs in. The native app also asks it before it accepts an address that a user typed.
// Each visitor can read the answer, so it names each field and never copies the settings or a row. A visitor has no
// user, so the read of the row has full authority.
routes.get(
    '/public-config',
    async (_request, ctx) =>
        Response.json({
            product: 'tinycld',
            sentryDsn: setting('sentryDsn'),
            environment: setting('environment') ?? 'production',
            privacyUrl: await linkSetting('privacyUrl'),
            sourceUrl: await linkSetting('sourceUrl'),
            org: await orgOf(ctx.admin.db),
        } satisfies PublicConfig),
    { public: true }
)
