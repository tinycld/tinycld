import { config, routes } from 'ferrobase:server'
import type { PublicConfig } from '@tinycld/core/shared/internal/lib/public-config'

/** The text of a setting of core, or null when the operator gave none. */
function setting(key: 'sentryDsn' | 'environment'): string | null {
    const value = config.get(key)
    return typeof value === 'string' && value !== '' ? value : null
}

// What the app needs before a user signs in. The native app also asks it before it accepts an address that a user typed.
// Each visitor can read the answer, so it names each field and never copies the settings or a row.
routes.get(
    '/public-config',
    () =>
        Response.json({
            product: 'tinycld',
            sentryDsn: setting('sentryDsn'),
            environment: setting('environment') ?? 'production',
        } satisfies PublicConfig),
    { public: true }
)
