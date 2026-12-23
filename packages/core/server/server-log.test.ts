import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { failedHooksOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { expect, onTestFinished, test, vi } from 'vitest'

function scratchDirectory() {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-server-log-test-'))
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
    return directory
}

test('a server that ends before it is ready fails the start with the reason from its log', async () => {
    const directory = scratchDirectory()
    const broken = join(directory, 'broken')
    writeFileSync(broken, "#!/bin/sh\necho 'the schema is wrong' >&2\nexit 3\n", { mode: 0o755 })
    vi.stubEnv('FERROBASE_BIN', broken)
    onTestFinished(() => void vi.unstubAllEnvs())
    const start = startWithLog(directory, binary => startServer({ app: directory, binary }))
    await expect(start).rejects.toThrow(/before it was ready \(code 3.*the schema is wrong/s)
})

test('a line of the settings is no failed hook', () => {
    const directory = scratchDirectory()
    const failures = [
        'ERROR ferrobase_js::after: after_hook_failed: an after hook failed; it is not run again',
        'ERROR ferrobase_js::after: after_hook_lost: an after hook run ended with no result',
        'ERROR ferrobase::live: after_hooks_lost: the pool of the commits is gone',
        'ERROR ferrobase_js::after: after_hook_dropped: too many',
        'WARN ferrobase_js::after: after_hook_skipped: too deep',
    ]
    const settings =
        'INFO ferrobase: server_code_settings after_hook_concurrency=4 after_hook_backlog=10000'
    writeFileSync(join(directory, 'server.log'), [settings, ...failures, ''].join('\n'))
    expect(failedHooksOf(directory)).toEqual(failures)
})
