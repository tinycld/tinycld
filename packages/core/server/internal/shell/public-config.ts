import { config, kv, log, routes } from 'ferrobase:server'
import {
    httpsAddressSchema,
    type PublicConfig,
} from '@tinycld/core/shared/internal/lib/public-config'

/** The text of a setting of core, or null when the operator gave none. */
function setting(key: 'sentryDsn' | 'environment' | 'privacyUrl' | 'sourceUrl'): string | null {
    const value = config.get(key)
    return typeof value === 'string' && value !== '' ? value : null
}

/** One line for each wrong value. The store keeps the mark, because a route has no memory between two calls. */
async function warnOnce(key: string, value: string): Promise<void> {
    const mark = `public-config.not-https:${key}:${value.slice(0, 200)}`
    // Without the mark the line comes again, which is better than no answer for the visitor
    const isNew = await kv.set(mark, true, { ifAbsent: true }).catch(() => true)
    if (isNew) {
        log.warn('core.public-config', 'the setting is not an https address, so it has no effect', {
            setting: key,
        })
    }
}

async function linkSetting(key: 'privacyUrl' | 'sourceUrl'): Promise<string | null> {
    const value = setting(key)
    if (value === null || httpsAddressSchema.safeParse(value).success) return value
    await warnOnce(key, value)
    return null
}

// What the app needs before a user signs in. The native app also asks it before it accepts an address that a user typed.
// Each visitor can read the answer, so it names each field and never copies the settings or a row.
routes.get(
    '/public-config',
    async () =>
        Response.json({
            product: 'tinycld',
            sentryDsn: setting('sentryDsn'),
            environment: setting('environment') ?? 'production',
            privacyUrl: await linkSetting('privacyUrl'),
            sourceUrl: await linkSetting('sourceUrl'),
        } satisfies PublicConfig),
    { public: true }
)
