import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { requestedSeedAnchor } from '../../../lib/seed/seed-anchor'

// The workers and their test servers take the environment of this process. `test-server` has no flag for a
// setting, so a setting of the run goes here.
const APP_DIR = resolve(import.meta.dirname, '../../..')

// A link needs the origin of the public URL, and `test-server` sets that to `http://127.0.0.1` because the port of a
// worker is not known before its start. So a spec takes only the part after `#` from a link of a mail.
const LINKS = {
    FERROBASE_AUTH_URLS_INVITE: 'http://127.0.0.1/a/accept-invite#token={token}',
    FERROBASE_AUTH_URLS_RESET: 'http://127.0.0.1/a/reset-password#token={token}',
    FERROBASE_AUTH_URLS_SETUP: 'http://127.0.0.1/a/setup#token={token}',
}

// Interim: the test server then reads the client address from `X-Forwarded-For`, which only the Node client of
// `accounts.ts` sends (see `nextAddress` there). A page sends no such header and keeps its address. Only this process, its
// workers and their test servers have the setting: `dev`, `serve` and the build are never children of it.
const TRUSTED_PROXY = { FERROBASE_HTTP_TRUSTED_PROXY: '127.0.0.1/32' }

export default function globalSetup() {
    if (!existsSync(resolve(APP_DIR, '../build/build.json'))) {
        throw new Error('there is no web build in ../build: run `pnpm run e2e`, which builds it')
    }
    process.env.FERROBASE_BIN ??= resolve(APP_DIR, '../ferrobase/ferrobase')
    Object.assign(process.env, LINKS, TRUSTED_PROXY)
    requestAnchor()
}

/** `TINYCLD_SEED_ANCHOR=2027-03-01 pnpm run e2e` runs the specs on a seed of another day. */
function requestAnchor() {
    const requested = requestedSeedAnchor(process.env.TINYCLD_SEED_ANCHOR)
    if (requested === null) return
    process.env.FERROBASE_PKG_CORE_SEED_ANCHOR = requested
    // The clock is in the key of a kept snapshot, and the anchor is not. With the clock of the default run (`today`),
    // this run and the default runs of the day would share one snapshot.
    process.env.FERROBASE_SEED_CLOCK = 'fixed'
}
