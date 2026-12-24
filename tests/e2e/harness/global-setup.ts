import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { outDirsOf } from '../../../scripts/out-dirs.mjs'

// The workers and their test servers take the environment of this process. `test-server` has no flag for a
// setting, so a setting of the run goes here.
const APP_DIR = resolve(import.meta.dirname, '../../..')

// A link needs the origin of the public URL, and `test-server` sets that to `http://127.0.0.1` because the port of a
// worker is not known before its start. So a spec takes only the part after `#` from a link of a mail.
const LINKS = {
    FERROBASE_AUTH_URLS_INVITE: 'http://127.0.0.1/a/accept-invite#token={token}',
    FERROBASE_AUTH_URLS_RESET: 'http://127.0.0.1/a/reset-password#token={token}',
    FERROBASE_AUTH_URLS_SETUP: 'http://127.0.0.1/a/setup#token={token}',
    FERROBASE_AUTH_URLS_VERIFY: 'http://127.0.0.1/a/verify-email#token={token}',
    FERROBASE_AUTH_URLS_EMAIL_CHANGE: 'http://127.0.0.1/a/confirm-email#token={token}',
}

export default function globalSetup() {
    // `scripts/e2e.mjs` has one build for each project. The workers and the specs read this.
    const build = process.env.TINYCLD_E2E_BUILD ?? outDirsOf(APP_DIR).build
    process.env.TINYCLD_E2E_BUILD = build
    if (!existsSync(resolve(APP_DIR, build, 'build.json'))) {
        throw new Error(`there is no web build in ${build}: run \`pnpm run e2e\`, which builds it`)
    }
    process.env.FERROBASE_BIN ??= resolve(APP_DIR, '../ferrobase/ferrobase')
    Object.assign(process.env, LINKS)
}
