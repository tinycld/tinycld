import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLockfile } from './lockfile.mjs'

test('a lane with a feature passes with a current lockfile, and fails after a new dependency', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-lockfile-test-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const manifest = (dir, value) =>
        writeFileSync(
            join(app, dir, 'package.json'),
            JSON.stringify({ version: '1.0.0', ...value })
        )
    const lockfile = () => readFileSync(join(app, 'pnpm-lock.yaml'), 'utf8')

    mkdirSync(join(app, 'packages/fruit'), { recursive: true })
    mkdirSync(join(app, 'local'))
    writeFileSync(join(app, 'pnpm-workspace.yaml'), 'packages: ["packages/*"]\n')
    manifest('.', { name: 'app', private: true })
    manifest('local', { name: 'local' })
    // A `link:` dependency needs no registry
    manifest('packages/fruit', {
        name: '@tinycld/fruit',
        dependencies: { local: 'link:../../local' },
    })
    execFileSync('pnpm', ['install', '--lockfile-only', '--offline'], { cwd: app, stdio: 'pipe' })
    const before = lockfile()

    const current = checkLockfile(app)
    assert.equal(current.status, 0, current.stdout + current.stderr)

    manifest('packages/fruit', {
        name: '@tinycld/fruit',
        dependencies: { local: 'link:../../local', added: '1.0.0' },
    })
    const stale = checkLockfile(app)
    assert.equal(stale.status, 1)
    assert.match(stale.stdout + stale.stderr, /ERR_PNPM_\w*OUTDATED_LOCKFILE/)

    assert.equal(lockfile(), before)
    assert.equal(readdirSync(app).includes('node_modules'), false)
})
