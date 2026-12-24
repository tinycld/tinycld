import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

let directory: string
let binary: string
let runs: string

beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-server-build-test-'))
    runs = join(directory, 'runs')
    binary = join(directory, 'ferrobase')
    writeFileSync(binary, `#!/bin/sh\necho run >> '${runs}'\necho 'the build broke' >&2\nexit 1\n`)
    chmodSync(binary, 0o755)
})

afterEach(() => rmSync(directory, { recursive: true, force: true }))

/** All waiters fail at the same time, so each needs its check before the first one ends. */
const expectEachToFail = (waiters: Promise<string>[], message: string) =>
    Promise.all(waiters.map(waiter => expect(waiter).rejects.toThrow(message)))

describe('the shared build of the server tests', () => {
    test('a build that fails fails each waiter with its output, and no second build starts', async () => {
        const waiters = [1, 2, 3].map(() => serverBuild(directory, binary))
        await expectEachToFail(waiters, 'the build broke')
        await expect(serverBuild(directory, binary)).rejects.toThrow('the build broke')
        expect(readFileSync(runs, 'utf8')).toBe('run\n')
    })

    // The binary makes no output, so the rename of the build throws
    test('a build whose result cannot be published fails each waiter', async () => {
        writeFileSync(binary, '#!/bin/sh\nexit 0\n')
        const waiters = [1, 2].map(() => serverBuild(directory, binary))
        await expectEachToFail(waiters, 'ENOENT')
    })

    test('a waiter fails when the process of the build ended with no result', async () => {
        // No process has this id: it is over the limit of the system
        writeFileSync(join(directory, 'claim'), '999999999')
        await expect(serverBuild(directory, binary)).rejects.toThrow('ended before the build')
        expect(existsSync(runs)).toBe(false)
    })
})
