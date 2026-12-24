import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { failedHooksOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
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

const FAILS = `
import { routes } from 'ferrobase:server'
routes.post('/fail', async request => { throw new Error('the reason of ' + (await request.text())) }, { public: true })
`

test('the error of a call that failed has the lines of the log of that call, and not of an earlier one', async () => {
    const app = makeScratchApp({ 'server/index.ts': FAILS })
    onTestFinished(app.remove)
    addPage(app)
    const server = await startWithLog(scratchDirectory(), binary =>
        startServer({ app: app.dir, binary, env: 'test' })
    )
    onTestFinished(server.stop)
    const call = (body: string) =>
        withLog(server, async () => {
            const { url } = server
            const { status } = await fetch(`${url}/api/widgets/fail`, { method: 'POST', body })
            expect(status).toBe(200)
        })
    await expect(call('call one')).rejects.toThrow(/500.* took \d+ ms.*the reason of call one/s)
    await expect(call('call two')).rejects.toThrow(/since its start(?!.*call one).*of call two/s)

    // The error of an abort: calls share it, and its message cannot change
    const signal = AbortSignal.abort()
    const stopped = () => withLog(server, async () => signal.throwIfAborted())
    const errors = await Promise.all([stopped(), stopped()].map(each => each.catch(error => error)))
    for (const error of errors) {
        expect(error.message.match(/The call took/g)).toHaveLength(1)
        expect(error.cause).toBe(signal.reason)
    }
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
