import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { outDirsOf } from '../../../scripts/out-dirs.mjs'

const APP_DIR = resolve(import.meta.dirname, '../../..')

export default function globalSetup() {
    // `scripts/e2e.mjs` has one build for each project. The workers and the specs read this.
    const build = process.env.TINYCLD_E2E_BUILD ?? outDirsOf(APP_DIR).build
    process.env.TINYCLD_E2E_BUILD = build
    if (!existsSync(resolve(APP_DIR, build, 'build.json'))) {
        throw new Error(`there is no web build in ${build}: run \`pnpm run e2e\`, which builds it`)
    }
    process.env.FERROBASE_BIN ??= resolve(APP_DIR, '../ferrobase/ferrobase')
}
